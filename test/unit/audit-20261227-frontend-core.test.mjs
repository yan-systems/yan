import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const { marked } = require("../../vendor/marked.umd.js");
const { wholeReplyEvents } = require("../../server/model/sse.js");

const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

test("换根清理 intentRejects、intents、intentGlances/intentGlancing 与 knownStepIds", async () => {
  const gate = deferred(),
    oldStore = { root: "A" },
    newStore = { root: "B" };
  let metaCalls = 0;
  const f = load([
    "intentRejects",
    "intents",
    "intentGlances",
    "intentGlancing",
    "knownStepIds",
    "glanceIntent",
    "resetRootScope",
    `setup: (oldStore, gate, bumpMeta) => {
      bootstrap.store = oldStore;
      resetRootScope();
      readIntent = async () => {
        await gate.promise;
        return { intent: { nodes: { root: { claim: "旧根图", check: "ok", needs: [], anchors: [], state: "open", rev: 1 } }, log: [] }, version: "v1" };
      };
      intentPrints = async () => ({});
      renderChatMeta = bumpMeta;
    }`
  ]);
  f.setup(oldStore, gate, () => metaCalls++);
  const c = { id: "c1", workdir: "E:/proj", messages: [] };
  f.intentRejects.set("c1", { answer: "a1", items: [] });
  f.intents.set("c1", { intent: { nodes: {}, log: [] }, now: {} });
  f.intentGlances.set("e:/proj", { intent: { nodes: {}, log: [] }, now: {} });
  f.knownStepIds.set("m1", new Map([["s1", "done"]]));

  const pending = f.glanceIntent(c);
  // 用另一个目录验证在途请求不跨根写入或误删新根状态
  f.intentGlancing.delete("e:/proj");
  const c2 = { id: "c2", workdir: "E:/other", messages: [] };
  const inFlight = f.glanceIntent(c2);
  assert.equal(f.intentGlancing.has("e:/other"), true);

  f.setup(newStore, gate, () => metaCalls++);
  assert.equal(f.intentRejects.size, 0);
  assert.equal(f.intents.size, 0);
  assert.equal(f.intentGlances.size, 0);
  assert.equal(f.intentGlancing.size, 0);
  assert.equal(f.knownStepIds.size, 0);

  // 新根里同路径开始新一次 glance，旧根回包不得写入也不得删掉新根的 in-flight 标记
  f.intentGlancing.add("e:/other");
  gate.resolve();
  await Promise.all([pending, inFlight]);
  assert.equal(f.intentGlances.size, 0);
  assert.equal(f.intentGlancing.has("e:/other"), true);
  assert.equal(metaCalls, 0);
});

test("maybeAutoTitle：换根后旧请求的 finally 不清除新根 titlingIds/titleRetries 也不触发重试", async () => {
  const firstGate = deferred(),
    secondGate = deferred(),
    oldStore = { root: "A" },
    newStore = { root: "B" };
  let calls = 0;
  const response = title =>
    new Response(wholeReplyEvents({ choices: [{ message: { content: title } }], usage: { total_tokens: 5 } }), {
      headers: { "content-type": "text/event-stream" }
    });
  const f = load([
    "maybeAutoTitle",
    "titlingIds",
    "titleRetries",
    "resetRootScope",
    `setup: (storeRef, req) => {
      bootstrap.store = storeRef;
      store.settings.autoTitle = true;
      quotaExhausted = () => false;
      spendTokens = renderQuota = markDirty = saveStore = renderHistory = () => {};
      requestChat = req;
    }`,
    "switchStore: next => { bootstrap.store = next; resetRootScope(); }"
  ]);
  f.setup(oldStore, async () => {
    calls++;
    return calls === 1 ? firstGate.promise : secondGate.promise;
  });
  const oldConv = {
    id: "same-id",
    title: "旧",
    messages: [
      { id: "u1", role: "user", content: "旧问题" },
      { id: "a1", role: "assistant", content: "旧答复", status: "complete" }
    ]
  };
  const newConv = {
    id: "same-id",
    title: "新",
    messages: [{ id: "u2", role: "user", content: "新问题" }]
  };

  const p1 = f.maybeAutoTitle(oldConv, { id: "m" });
  // 触发一次排队重试记录
  await f.maybeAutoTitle(oldConv, { id: "m" });
  assert.equal(f.titleRetries.has("same-id"), true);

  f.switchStore(newStore);
  // 换根清理也要清掉旧根的在途登记，否则新根同 id 的对话永远轮不到拟题
  assert.equal(f.titlingIds.size, 0);
  assert.equal(f.titleRetries.size, 0);
  const p2 = f.maybeAutoTitle(newConv, { id: "m" });
  assert.equal(calls, 2);
  assert.equal(f.titlingIds.has("same-id"), true);

  // 旧请求以失败收尾：不得清掉新根的 titlingIds，也不得排队重试旧对话
  firstGate.resolve(new Response("err", { status: 500 }));
  await p1;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.titlingIds.has("same-id"), true);
  assert.equal(calls, 2);

  secondGate.resolve(response("新题"));
  await p2;
  assert.equal(newConv.title, "新题");
  assert.equal(f.titlingIds.has("same-id"), false);
});

test("settleSkillEditor：换根或 AbortError 后静默退出，不弹 toast、不递归、不重画设置", async () => {
  const saveGate = deferred(),
    refreshGate = deferred(),
    toasts = [];
  let renders = 0,
    saves = 0;
  const f = load([
    "settleSkillEditor",
    "resetRootScope",
    "getEditing: () => skillEditing",
    "setEditing: v => { skillEditing = v; }",
    "isSaving: () => skillSaving",
    `setup: (saveImpl, refreshImpl, onToast, onRender) => {
      bootstrap.store = { root: "A" };
      resetRootScope();
      storeBridge = saveImpl;
      refreshSkills = refreshImpl;
      toast = onToast;
      renderSettings = onRender;
    }`,
    "switchStore: root => { bootstrap.store = { root }; resetRootScope(); }"
  ]);
  f.setup(
    async () => {
      saves++;
      return saveGate.promise;
    },
    async () => refreshGate.promise,
    msg => toasts.push(msg),
    () => renders++
  );
  const draft = { dir: "d1", name: "n", description: "desc", body: "v1", from: "old" };
  f.setEditing(draft);
  const p1 = f.settleSkillEditor();
  // 等途中改字（若未换根会递归再存）并换根
  draft.body = "v2";
  f.switchStore("B");
  assert.equal(f.isSaving(), false, "换根时复位 skillSaving");
  saveGate.resolve({ dir: "d1-new" });
  await p1;
  assert.equal(draft.dir, "d1");
  assert.equal(saves, 1);
  assert.equal(renders, 0);
  assert.deepEqual(toasts, []);

  // refreshSkills 期间换根同样静默退出
  const refreshGate2 = deferred();
  f.setup(
    async () => ({ dir: "d2" }),
    async () => {
      f.switchStore("C");
      return refreshGate2.promise;
    },
    msg => toasts.push(msg),
    () => renders++
  );
  const draft2 = { dir: "d2", name: "n2", description: "d", body: "b1", from: "old" };
  f.setEditing(draft2);
  const p2 = f.settleSkillEditor();
  draft2.body = "b2";
  refreshGate2.resolve();
  await p2;
  assert.equal(renders, 0);
  assert.deepEqual(toasts, []);
  assert.equal(f.getEditing(), draft2);

  // 同根 AbortError 也不弹 toast
  f.setup(
    async () => {
      throw new DOMException("aborted", "AbortError");
    },
    async () => {},
    msg => toasts.push(msg),
    () => renders++
  );
  f.setEditing({ dir: "d3", name: "n3", description: "d", body: "b", from: "old" });
  await f.settleSkillEditor();
  assert.deepEqual(toasts, []);
  assert.equal(renders, 0);
  assert.equal(f.isSaving(), false);
});

test("releaseFooter check() 使用 beginReleaseOp/releaseOpCurrent 丢弃过期检查回包", async () => {
  const makeEl = (extra = {}) => ({
    textContent: "",
    innerHTML: "",
    title: "",
    disabled: false,
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) {
      this[type] = fn;
    },
    querySelector: () => null,
    append() {},
    ...extra
  });
  const label = makeEl(),
    status = makeEl(),
    version = makeEl(),
    nav = makeEl();
  const button = makeEl({ querySelector: selector => (selector === "span" ? label : null) });
  const dom = {
    createElement: () => makeEl(),
    querySelector: selector =>
      ({
        ".settings-nav": nav,
        "#releaseFooter": null,
        "#releaseCheck": button,
        "#releaseStatus": status,
        "#releaseVersion": version
      })[selector] || null
  };
  const first = deferred(),
    second = deferred();
  let calls = 0;
  const f = load([
    "renderReleaseFooter",
    `setup: (dom, req) => {
      document = dom;
      bridge = req;
      bootstrap.store = { root: "S1" };
      bootstrap.version = "1.4.23";
    }`,
    "switchStore: root => { bootstrap.store = { root }; renderReleaseFooter(); }"
  ]);
  f.setup(dom, () => (++calls === 1 ? first.promise : second.promise));
  f.renderReleaseFooter();
  button.click();
  // 换根使第一次检查失效，再发第二次检查
  f.switchStore("S2");
  button.click();
  first.resolve({ status: "available", version: "9.9.9", url: "https://example.com/old.zip" });
  await tick();
  assert.equal(status.textContent, "");
  assert.equal(button.disabled, true, "过期回包不得恢复新检查的按钮状态");

  second.resolve({ status: "current" });
  await tick();
  assert.equal(status.textContent, "已是最新版本");
  assert.equal(button.disabled, false);

  // 失败路径同样忽略过期回包
  const third = deferred();
  f.setup(dom, () => third.promise);
  f.renderReleaseFooter();
  button.click();
  f.switchStore("S3");
  third.reject(Error("old check failed"));
  await tick();
  assert.equal(status.textContent, "");
});

test("rewindAnswer 恢复成功后失效 intentGlances/intents、触发 workQueueRefresh 并刷新 renderChatMeta", async () => {
  const refreshed = [],
    metaUpdated = [];
  const f = load([
    "rewindAnswer",
    "intents",
    "intentGlances",
    "store",
    `setup: (refreshed, metaUpdated) => {
      currentId = "c1";
      view = "chat";
      bootstrap.store = { root: "S1" };
      askConfirm = async () => true;
      claimConversation = async () => true;
      syncLeases = () => {};
      markDirty = () => {};
      saveStore = () => {};
      renderConversation = () => {};
      refreshArchive = async () => {};
      toast = () => {};
      workQueueRefresh = c => refreshed.push(c.id);
      renderChatMeta = c => metaUpdated.push(c.id);
      storeBridge = async route =>
        route === "/api/checkpoint/diff"
          ? { changes: [{ path: "a.txt", kind: "changed" }], version: "v1" }
          : { restored: 1, removed: 0, failed: [] };
    }`
  ]);
  f.setup(refreshed, metaUpdated);
  const c = { id: "c1", workdir: "E:/Proj", messages: [] };
  const msg = { id: "a1", role: "assistant", checkpoint: { root: "E:\\Proj\\", at: "2026-01-01T00:00:00.000Z", files: 1 } };
  c.messages.push(msg);
  f.intents.set("c1", { intent: { nodes: {}, log: [] }, now: {} });
  f.intentGlances.set("e:/proj", { intent: { nodes: {}, log: [] }, now: {} });
  await f.rewindAnswer(c, msg);
  assert.equal(f.intents.has("c1"), false);
  assert.equal(f.intentGlances.has("e:/proj"), false);
  assert.deepEqual(refreshed, ["c1"]);
  assert.deepEqual(metaUpdated, ["c1"]);
});

test("flushUsage indexOf 为 -1 时不 splice 掉最后一个未发送批次", async () => {
  const sent = [];
  const f = load([
    "flushUsage",
    "getBatches: () => usageBatches",
    `setup: sent => {
      bootstrap.store = { root: "S1" };
      const b1 = { root: "S1", batchId: "b1", items: [{ day: "2026-01-01", kind: "main", amount: 1 }] };
      const b2 = { root: "S1", batchId: "b2", items: [{ day: "2026-01-01", kind: "main", amount: 2 }] };
      usageBatches = [b1, b2];
      bridge = async (_route, batch) => {
        sent.push(batch.batchId);
        if (batch.batchId === "b1") {
          // 模拟 b1 在等待回执期间已从数组移除，只剩 b2
          usageBatches.shift();
          bootstrap.store = { root: "S2" };
        }
        return {};
      };
    }`
  ]);
  f.setup(sent);
  await f.flushUsage();
  assert.deepEqual(
    f.getBatches().map(b => b.batchId),
    ["b2"]
  );
  assert.deepEqual(sent, ["b1"]);
});

test("i18n 查找使用 Object.hasOwn，不命中 Object.prototype 键", () => {
  globalThis.YAN_EN = { 测试: "Test" };
  const prevNodeFilter = globalThis.NodeFilter;
  globalThis.NodeFilter = /** @type {any} */ ({ SHOW_TEXT: 4 });
  try {
    const { t, tr } = load(["t", "tr"]);
    for (const key of ["toString", "constructor", "hasOwnProperty", "__proto__"]) {
      assert.equal(t(key), key);
      assert.equal(tr(key), key);
      assert.equal(t`${key}`, key);
    }
    assert.equal(t("测试"), "Test");
    const attrs = { title: "toString", placeholder: "constructor" };
    const el = {
      getAttribute: name => attrs[name] || null,
      setAttribute: (name, value) => {
        attrs[name] = value;
      }
    };
    const root = { querySelectorAll: () => [el] };
    const f2 = load([
      "translateStatic",
      "run: root => { const saved = document.createTreeWalker; document.createTreeWalker = () => ({ nextNode: () => null }); document.title = 'toString'; try { translateStatic(root); return document.title; } finally { document.createTreeWalker = saved; } }"
    ]);
    assert.equal(f2.run(root), "toString");
    assert.equal(attrs.title, "toString");
    assert.equal(attrs.placeholder, "constructor");
  } finally {
    if (prevNodeFilter === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = prevNodeFilter;
    delete globalThis.YAN_EN;
  }
});

test("markdownVisuals 复用 EMBEDS 中的 html 嵌件定义与 legacyViz", () => {
  const f = load(["markdownVisuals", "EMBEDS", "setup: m => { window.marked = m; }"]);
  f.setup(marked);
  const sample = "```html\n<p>a</p>\n```\n\n```echarts\n{}\n```\n\n```pre\ngraph TD\nA-->B\n```";
  assert.equal(f.markdownVisuals(sample).length, 3);
  const htmlEmbed = f.EMBEDS.find(item => item.name === "html");
  const orig = htmlEmbed.fence;
  htmlEmbed.fence = lang => lang === "custom-viz";
  try {
    assert.deepEqual(f.markdownVisuals("```html\n<p>a</p>\n```\n\n```custom-viz\nhello\n```"), ["hello"]);
  } finally {
    htmlEmbed.fence = orig;
  }
});

test("archive：commitLibraryRename、newArchiveFolder、moveArchiveItem 换根报错时不弹 toast", async () => {
  const toasts = [];
  const g = load([
    "commitLibraryRename",
    "newArchiveFolder",
    "moveArchiveItem",
    "setRenaming: v => { libraryRenaming = v; }",
    "setBridge: fn => { bridge = fn; }",
    `setup: toasts => {
      bootstrap.store = { root: "A" };
      archiveDir = () => bootstrap.store.root + "/卷宗";
      toast = msg => toasts.push(msg);
      refreshArchive = async () => {};
      renderLibrary = () => {};
    }`
  ]);
  g.setup(toasts);
  g.setBridge(async () => {
    throw Error("存储位置已变化");
  });
  g.setRenaming("a.txt");
  await g.commitLibraryRename("b.txt");
  await g.newArchiveFolder();
  await g.moveArchiveItem("a.txt", "folder");
  assert.deepEqual(toasts, []);

  g.setBridge(async () => {
    throw Error("已有同名文件");
  });
  g.setRenaming("a.txt");
  await g.commitLibraryRename("b.txt");
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /改名失败/);
});

test("preview-runtime：loadLib 使用 Object.hasOwn 并清理失败缓存；applyTheme 拒绝 /* 与 */", async () => {
  const src = readFileSync(new URL("../../web/preview-runtime.js", import.meta.url), "utf8");
  const listeners = {},
    scripts = [];
  let tokenSheet;
  const makeNode = tag => {
    const node = {
      tag,
      dataset: {},
      style: {},
      textContent: "",
      attributes: [],
      prepend(...nodes) {
        if (!tokenSheet && nodes[0]) tokenSheet = nodes[0];
      },
      append(child) {
        if (tag === "head" && child?.tag === "script") {
          scripts.push(child);
          setImmediate(() => child.onerror?.());
        }
      },
      removeAttribute() {},
      setAttribute() {},
      getAttribute() {
        return "";
      },
      hasAttribute() {
        return false;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      remove() {}
    };
    return node;
  };
  const doc = {
    documentElement: makeNode("html"),
    head: makeNode("head"),
    body: makeNode("body"),
    getElementById: () => null,
    createElement: makeNode,
    querySelector: () => null,
    querySelectorAll: () => [],
    dispatchEvent() {}
  };
  const parent = { postMessage() {} };
  const win = {
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    dispatchEvent() {},
    localStorage: {},
    sessionStorage: {}
  };
  const fn = new Function(
    "window",
    "document",
    "parent",
    "location",
    "ResizeObserver",
    "addEventListener",
    "DOMParser",
    "innerHeight",
    "URL",
    "getComputedStyle",
    src
  );
  fn(
    win,
    doc,
    parent,
    { hash: "#p1" },
    class {
      observe() {}
    },
    () => {},
    class {
      parseFromString(html) {
        const lib = html.match(/yan:([^"]+)/)?.[1] || "";
        return {
          title: "",
          documentElement: makeNode("html"),
          head: makeNode("head"),
          body: makeNode("body"),
          querySelectorAll: sel =>
            sel === "script" && lib ? [{ type: "text/javascript", textContent: "", getAttribute: () => `yan:${lib}` }] : []
        };
      }
    },
    600,
    { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    () => ({ getPropertyValue: () => "" })
  );

  // applyTheme 拒绝 ; { } /* */
  listeners.message({
    source: parent,
    data: {
      id: "p1",
      type: "yan-preview-theme",
      theme: {
        dark: false,
        scheme: "light",
        vars: {
          ok: "#fff",
          "bad-open": "red /* comment",
          "bad-close": "red */",
          "bad-semi": "red;color:blue"
        }
      }
    }
  });
  assert.match(tokenSheet.textContent, /--ok:#fff/);
  assert.doesNotMatch(tokenSheet.textContent, /bad-open|bad-close|bad-semi/);

  // loadLib 失败后清理 loading[name]，下次重试会再次创建 script；原型键被拒绝
  const render = html => listeners.message({ source: parent, data: { id: "p1", type: "yan-preview-render", html, theme: { vars: {} } } });
  render('<script src="yan:echarts"></script>');
  await new Promise(resolve => setTimeout(resolve, 20));
  render('<script src="yan:echarts"></script>');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(scripts.length, 2, "失败后应删除 loading 缓存以便重试");

  render('<script src="yan:toString"></script>');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(scripts.length, 2, "原型键不应触发脚本载入");

  // 独立导出缺库时也清理 loading[name]（若补充了库，重试可再次创建脚本）
  const standaloneErrors = [],
    standaloneConfig = { html: '<script src="yan:echarts"></script>', theme: { vars: {} }, libraries: {} };
  const sDoc = {
    documentElement: makeNode("html"),
    head: makeNode("head"),
    body: makeNode("body"),
    getElementById: id => (id === "yan-preview-export" ? { textContent: JSON.stringify(standaloneConfig) } : null),
    createElement: makeNode,
    querySelector: () => null,
    querySelectorAll: () => [],
    dispatchEvent() {}
  };
  const sParent = { postMessage: msg => msg.type === "yan-preview-state" && msg.state === "error" && standaloneErrors.push(msg.detail) };
  fn(
    { addEventListener() {}, dispatchEvent() {}, localStorage: {}, sessionStorage: {} },
    sDoc,
    sParent,
    { hash: "" },
    class {
      observe() {}
    },
    () => {},
    class {
      parseFromString() {
        return {
          title: "",
          documentElement: makeNode("html"),
          head: makeNode("head"),
          body: makeNode("body"),
          querySelectorAll: sel =>
            sel === "script" ? [{ type: "text/javascript", textContent: "", getAttribute: () => "yan:echarts" }] : []
        };
      }
    },
    600,
    { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    () => ({ getPropertyValue: () => "" })
  );
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(standaloneErrors.length, 1);
  assert.match(standaloneErrors[0], /缺少库：echarts/);
});

test("usageCard：日期格子支持 tabindex/aria-label 与 focusin/focusout 浮签", () => {
  const listeners = {};
  const tipClasses = new Set(["hidden"]);
  const tip = {
    innerHTML: "",
    classList: {
      remove: c => tipClasses.delete(c),
      add: c => tipClasses.add(c)
    }
  };
  const card = {
    open: true,
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    closest: () => null
  };
  const prevDOMRect = globalThis.DOMRect;
  const f = load([
    "usageBodyHtml",
    "bindUsageCard",
    "doc: () => document",
    `setup: (card, tip) => {
      usageDays = { "2026-01-02": { main: 1200, image: 2 } };
      usageYear = 2026;
      refreshUsage = async () => {};
      placeFloating = () => {};
      document.querySelector = sel => (sel === "#usageCard" ? card : sel === "#usageTip" ? tip : null);
      globalThis.DOMRect = class { constructor(x, y, w, h) { Object.assign(this, { x, y, w, h }); } };
    }`
  ]);
  const prevQuerySelector = f.doc().querySelector;
  try {
    f.setup(card, tip);
    const html = f.usageBodyHtml();
    assert.match(html, /tabindex="0" aria-label="2026-01-02 · 1200 · 2 张" data-usage-day="2026-01-02"/);
    f.bindUsageCard();
    assert.equal(typeof listeners.focusin, "function");
    assert.equal(typeof listeners.focusout, "function");
    const cell = {
      dataset: { usageDay: "2026-01-02" },
      closest: () => cell,
      getBoundingClientRect: () => ({ x: 10, y: 20, width: 12, height: 12 })
    };
    listeners.focusin({ target: cell });
    assert.equal(tipClasses.has("hidden"), false);
    assert.match(tip.innerHTML, /1200/);
    // 在日期格之间移动焦点不隐藏浮签
    listeners.focusout({ relatedTarget: cell });
    assert.equal(tipClasses.has("hidden"), false);
    // 移出到非日期格时隐藏浮签
    listeners.focusout({ relatedTarget: { closest: () => null } });
    assert.equal(tipClasses.has("hidden"), true);
  } finally {
    f.doc().querySelector = prevQuerySelector;
    if (prevDOMRect === undefined) delete globalThis.DOMRect;
    else globalThis.DOMRect = prevDOMRect;
  }
});

test("runDelegate：helperHistory 超过窗口一半时用 summarize 折叠更早趟并保留最近一趟与交替角色", async () => {
  const summarizeCalls = [],
    roundHistories = [];
  const f = load([
    "runDelegate",
    `setup: (summarizeCalls, roundHistories) => {
      store.conversations = [];
      store.profiles = [{ id: "p1", name: "M", contextWindow: 400 }];
      toolDefinitions = () => [{ type: "function", function: { name: "read_file" } }];
      systemPrompt = () => "";
      ledgerNote = () => "";
      loadLedger = async () => null;
      warmConversation = async () => {};
      settledDigest = () => "";
      refreshSteps = () => {};
      saveStore = saveStoreSoon = markDirty = () => {};
      prompt = (key, vars) => (key === "assistant.summary" ? "[摘要]" + vars.summary : key === "assistant.summaryAck" ? "收到" : key === "assistant.fold" ? "[折]" + vars.transcript : key);
      summarize = async (_profile, ask) => {
        summarizeCalls.push(ask);
        return "早期两趟要点";
      };
      runRounds = async (sub, history) => {
        roundHistories.push(history.map(m => ({ role: m.role, content: m.content })));
        sub.content = "完成";
      };
    }`
  ]);
  f.setup(summarizeCalls, roundHistories);
  const run1 = {
    id: "r1",
    name: "delegate",
    title: "h",
    status: "done",
    sub: {
      id: "sub1",
      helper: "sub1",
      task: "甲".repeat(300),
      report: "回甲".repeat(100),
      content: "",
      reasoning: "",
      steps: [],
      status: "complete"
    }
  };
  const run2 = {
    id: "r2",
    name: "delegate",
    title: "h",
    status: "done",
    sub: {
      id: "sub2",
      helper: "sub1",
      task: "乙".repeat(300),
      report: "回乙".repeat(100),
      content: "",
      reasoning: "",
      steps: [],
      status: "complete"
    }
  };
  const run3 = { id: "r3", name: "helper", title: "h", status: "running" };
  const host = { id: "a1", role: "assistant", content: "", status: "complete", steps: [run1, run2, run3] };
  const c = { id: "c1", profileId: "p1", messages: [host], forks: [], threads: [] };
  const out = await f.runDelegate(
    run3,
    { title: "h", task: "第三趟" },
    { conversation: c, assistant: host, signal: new AbortController().signal },
    { id: "p1", contextWindow: 400 },
    run2,
    () => {}
  );
  assert.equal(out.ok, true);
  assert.equal(summarizeCalls.length, 1);
  assert.match(summarizeCalls[0], /\[折\]/);
  const roles = roundHistories[0].map(m => m.role);
  assert.deepEqual(roles, ["user", "assistant", "user", "assistant", "user"]);
  assert.equal(roundHistories[0][0].content, "[摘要]早期两趟要点");
  assert.equal(roundHistories[0][2].content, "乙".repeat(300));
  assert.equal(roundHistories[0][4].content, "第三趟");
  assert.match(out.display, /撮要 1 回/);

  // 短续派（未超一半窗口）不调 summarize
  const shortRun = { id: "r4", name: "helper", title: "h", status: "running" };
  const shortOut = await f.runDelegate(
    shortRun,
    { title: "h", task: "短趟" },
    { conversation: c, assistant: host, signal: new AbortController().signal },
    { id: "p1", contextWindow: 100000 },
    run2,
    () => {}
  );
  assert.equal(shortOut.ok, true);
  assert.equal(summarizeCalls.length, 1);
});
