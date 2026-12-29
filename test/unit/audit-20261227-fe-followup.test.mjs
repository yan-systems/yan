// 2026-12-27 前端跟进（Batch D）回归测试
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolveObjectURL } from "node:buffer";
import { load } from "./harness.mjs";

const EN = createRequire(import.meta.url)("../../i18n/en.js");
const wtRoot = new URL("../../", import.meta.url);
const readSrc = rel => readFileSync(new URL(rel, wtRoot), "utf8");

test("90-open：非 adopted 迁移也在 resetRootScope 后重新调用 mcpReady，且位于 rewatchBackground 之前", async () => {
  const order = [];
  const f = load([
    "switchStoreRoot",
    `setup: order => {
      bootstrap.store = { root: "A", chats: "A/chats", archive: "A/archive", files: "A/files" };
      bootstrap.work = { home: "A", chats: "A/chats", archive: "A/archive", files: "A/files" };
      rememberLegacyChatDir = () => {};
      legacyAttachmentOwner = () => "A";
      keepChatSpills = async () => order.push("keepSpills");
      collectChatSpills = () => [];
      resetArchiveState = () => {};
      resetEnvStatus = () => {};
      refreshSkills = () => {};
      readChatDeleteMarkers = () => {};
      saveConfigNow = options => order.push(["saveConfigNow", options?.force === true]);
      copyAttachmentSpills = async () => order.push("copyAttachmentSpills");
      syncChatsWithDisk = async () => order.push("syncChatsWithDisk");
      mcpReady = () => order.push("mcpReady");
      rewatchBackground = () => order.push("rewatchBackground");
      reconcileTimers = async () => order.push("reconcileTimers");
      onRootReset(() => order.push("resetRootScope"));
    }`
  ]);
  f.setup(order);
  await f.switchStoreRoot({ root: "B", work: "B", chats: "B/chats", archive: "B/archive", files: "B/files", adopted: false });
  assert.ok(order.indexOf("resetRootScope") >= 0);
  assert.ok(order.indexOf("syncChatsWithDisk") < order.indexOf("mcpReady"));
  assert.ok(order.indexOf("mcpReady") < order.indexOf("rewatchBackground"));
  assert.deepEqual(
    order.find(item => Array.isArray(item) && item[0] === "saveConfigNow"),
    ["saveConfigNow", true]
  );
});

test("60-mcp：1.1s pending 重试定时器在换根时清除，且 http-get 标签与 03-review 一致", async () => {
  const scheduled = [],
    cleared = [],
    counts = { list: 0 };
  const f = load([
    "mcpReady",
    "resetRootScope",
    "mcp",
    "bootstrap",
    `setup: ({ scheduled, cleared, counts }) => {
      bootstrap.store = { root: "A" };
      store.settings.mcpServers = { demo: { url: "https://example.com/mcp" } };
      store.settings.stage = { enabled: false };
      configBase = JSON.stringify({ settings: { mcpServers: store.settings.mcpServers, stage: store.settings.stage } });
      renderMcpStatus = () => {};
      stageSync = () => {};
      storeBridge = async route => {
        if (route === "/api/mcp/list") {
          counts.list += 1;
          return { servers: { demo: { ok: false, pending: true } } };
        }
        return {};
      };
      setTimeout = (fn, ms) => {
        const handle = { fn, ms, cleared: false };
        scheduled.push(handle);
        return handle;
      };
      clearTimeout = handle => {
        if (handle) {
          handle.cleared = true;
          cleared.push(handle);
        }
      };
    }`
  ]);
  f.setup({ scheduled, cleared, counts });
  await f.mcpReady();
  const retry = scheduled.find(item => item.ms === 1100);
  assert.ok(retry, "应排入 1.1s pending 重试");
  assert.equal(counts.list, 1);

  f.bootstrap.store = { root: "B" };
  f.resetRootScope();
  assert.equal(retry.cleared, true);
  assert.ok(cleared.includes(retry));
  retry.fn();
  assert.equal(counts.list, 1, "换根后即使手动触发旧回调也不得再发请求");

  assert.match(readSrc("src/15-tools/60-mcp.js"), /kind:\s*"http-get",\s*label:\s*"网址参数或认证头往外发"/);
  assert.match(readSrc("src/15-tools/03-review.js"), /label:\s*upload\s*\?\s*"带内容往外发"\s*:\s*"网址参数或认证头往外发"/);
});

test("20-command：watchBackground 10s 错误重试使用 store.conversations 中的活对象", async () => {
  const scheduled = [],
    watched = [],
    state = { failFirst: true };
  const f = load([
    "watchBackground",
    "bgWatches",
    "bootstrap",
    `state: () => store`,
    `setup: ({ scheduled, watched, state }) => {
      bootstrap.store = { root: "A" };
      holdAwake = () => {};
      renderClepsydra = () => {};
      bridge = async (route, payload) => {
        watched.push(payload.key);
        if (state.failFirst) {
          state.failFirst = false;
          throw Error("bridge down");
        }
        return { superseded: true };
      };
      setTimeout = (fn, ms) => {
        const handle = { fn, ms };
        scheduled.push(handle);
        return handle;
      };
      clearTimeout = () => {};
    }`
  ]);
  f.setup({ scheduled, watched, state });
  const oldStep = { id: "s1", bg: { id: "bg1", key: "k-old", state: "running" } };
  const oldMsg = { id: "m1", role: "assistant", steps: [oldStep] };
  const oldConv = { id: "c1", messages: [oldMsg] };
  f.state().conversations = [oldConv];

  f.watchBackground(oldConv, oldMsg, oldStep);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 10000);

  // 情形一：活对象已替换为新对象且仍在运行，应以活对象（k-live）重挂
  const liveStep = { id: "s1", bg: { id: "bg1", key: "k-live", state: "running" } };
  const liveMsg = { id: "m1", role: "assistant", steps: [liveStep] };
  const liveConv = { id: "c1", messages: [liveMsg] };
  f.state().conversations = [liveConv];
  f.bgWatches.clear();
  scheduled[0].fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(watched, ["k-old", "k-live"]);

  // 情形二：活对象已结束，即使旧副本仍标 running 也不应重挂
  state.failFirst = true;
  f.bgWatches.clear();
  f.watchBackground(oldConv, oldMsg, oldStep);
  await new Promise(resolve => setImmediate(resolve));
  const retry2 = scheduled.at(-1);
  f.state().conversations = [
    { id: "c1", messages: [{ id: "m1", role: "assistant", steps: [{ id: "s1", bg: { id: "bg1", key: "k-done", state: "done" } }] }] }
  ];
  const before = watched.length;
  f.bgWatches.clear();
  retry2.fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(watched.length, before);
});

test("10-state-db & 50-attachments：openIndexedDb 处理 onerror、超时、晚到连接与 onversionchange 后可重试", async () => {
  const requests = [],
    timers = [];
  const f = load([
    "openStateDb",
    "openFileDb",
    "openIndexedDb",
    `stateDbNow: () => stateDb`,
    `setup: ({ requests, timers }) => {
      indexedDB = {
        open(name, version) {
          const req = { name, version, result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
          requests.push(req);
          return req;
        }
      };
      setTimeout = (fn, ms) => {
        const handle = { fn, ms, cleared: false };
        timers.push(handle);
        return handle;
      };
      clearTimeout = handle => {
        if (handle) handle.cleared = true;
      };
    }`
  ]);
  f.setup({ requests, timers });

  // openFileDb：第一次 onerror，第二次成功，之后 onversionchange 清缓存，第三次重开
  const p1 = f.openFileDb();
  requests[0].error = Error("open failed");
  requests[0].onerror();
  await assert.rejects(p1, /open failed/);
  assert.equal(timers[0].cleared, true);

  let closed1 = 0;
  const db1 = {
    objectStoreNames: { contains: () => true },
    onversionchange: null,
    close: () => {
      closed1 += 1;
    }
  };
  const p2 = f.openFileDb();
  assert.notEqual(p2, p1);
  requests[1].result = db1;
  requests[1].onsuccess();
  assert.equal(await p2, db1);

  db1.onversionchange();
  assert.equal(closed1, 1);

  let closedLate = 0;
  const p3 = f.openFileDb();
  assert.notEqual(p3, p2);
  timers[2].fn();
  await assert.rejects(p3, /对话存储被另一处窗口占着/);
  // 超时后才到达的连接立即关掉
  requests[2].result = { close: () => (closedLate += 1) };
  requests[2].onsuccess();
  assert.equal(closedLate, 1);

  // openStateDb：sync throw 不缓存失败 promise，之后可正常打开
  const g = load([
    "openStateDb",
    `stateDbNow: () => stateDb`,
    `setup: () => {
      let attempt = 0;
      indexedDB = {
        open(name, version) {
          attempt += 1;
          if (attempt === 1) throw Error("sync blocked");
          const req = {
            name,
            version,
            result: { objectStoreNames: { contains: () => true }, close() {} },
            onupgradeneeded: null,
            onsuccess: null,
            onerror: null
          };
          queueMicrotask(() => req.onsuccess());
          return req;
        }
      };
    }`
  ]);
  g.setup();
  await assert.rejects(g.openStateDb(), /sync blocked/);
  const dbState = await g.openStateDb();
  assert.equal(g.stateDbNow(), dbState);
});

test("20-config & 20-backup：共用 FORBIDDEN_PROTO_KEYS", () => {
  const f = load(["FORBIDDEN_PROTO_KEYS", "mergeConfig3"]);
  assert.ok(f.FORBIDDEN_PROTO_KEYS instanceof Set);
  for (const key of ["__proto__", "constructor", "prototype"]) assert.equal(f.FORBIDDEN_PROTO_KEYS.has(key), true);

  const backupSrc = readSrc("src/17-settings/20-backup.js");
  assert.equal(backupSrc.includes("FORBIDDEN_KEYS"), false);
  assert.match(backupSrc, /FORBIDDEN_PROTO_KEYS\.has\(name\)/);
  assert.match(backupSrc, /FORBIDDEN_PROTO_KEYS\.has\(key\)/);

  const merged = f.mergeConfig3(
    { settings: {}, profiles: [], memory: { items: [] }, drafts: {} },
    JSON.parse(
      '{"settings":{},"profiles":[],"memory":{"items":[]},"drafts":{"__proto__":{"text":"x"},"constructor":{"text":"y"},"ok":{"text":"1"}}}'
    ),
    { settings: {}, profiles: [], memory: { items: [] }, drafts: {} }
  );
  assert.equal(Object.hasOwn(merged.drafts, "constructor"), false);
  assert.equal(Object.hasOwn(merged.drafts, "__proto__"), false);
  assert.equal(merged.drafts.ok.text, "1");
});

test("20-backup exportData：413 分块 base64 兜底（含文本 >64MB 与二进制 >3MB）及未暖 cold.files 缺件提示", async t => {
  const binSize = 3 * 1024 * 1024 + 5;
  const binBytes = new Uint8Array(binSize);
  for (let i = 0; i < binSize; i++) binBytes[i] = i % 251;
  const textBytes = new TextEncoder().encode("大文本原件".repeat(100));
  const notes = [],
    downloads = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "/api/chats/trail/get") return Response.json({ pieces: {} });
    if (url === "/api/files/get") {
      const body = JSON.parse(options.body);
      if (body.id === "big-bin" && body.meta)
        return Response.json({
          record: { id: "big-bin", kind: "file", name: "大文件.bin", mime: "application/octet-stream", size: binSize }
        });
      if (body.id === "big-bin" || body.id === "big-text") return Response.json({ error: "附件过大" }, { status: 413 });
      return Response.json({ record: null }, { status: 404 });
    }
    if (url === "/api/files/raw?id=big-bin&download=1")
      return new Response(binBytes, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
    if (url === "/api/files/raw?id=big-text&download=1")
      return new Response(textBytes, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    assert.fail(`未预期的请求：${url}`);
  });
  const page = load([
    "exportData",
    "attachmentBlob",
    `setup: ({ binSize, textLength, notes, downloads }) => {
      bootstrap.store = { root: "test" };
      bootstrap.work = { chats: "test/chats", files: "test/files" };
      store.conversations = [
        {
          id: "c1",
          messages: [
            {
              id: "u1",
              role: "user",
              attachments: [
                { id: "big-bin", kind: "file", name: "大文件.bin", mime: "application/octet-stream", size: binSize },
                { id: "big-text", kind: "text", name: "大文本.txt", mime: "text/plain", size: textLength }
              ]
            },
            {
              id: "a1",
              role: "assistant",
              status: "complete",
              steps: [],
              cold: { key: "missing-cold", files: [{ id: "cold-only-1", size: 12 }] }
            }
          ]
        }
      ];
      openFileDb = async () => { throw Error("没有暂存"); };
      toast = (text, duration) => notes.push({ text, duration });
      downloadHref = href => downloads.push(href);
    }`
  ]);
  page.setup({ binSize, textLength: textBytes.length, notes, downloads });
  await page.exportData(true);
  assert.equal(downloads.length, 1);
  const backup = JSON.parse(await resolveObjectURL(downloads[0]).text());
  URL.revokeObjectURL(downloads[0]);

  assert.equal(backup.attachments.length, 2);
  const gotBin = backup.attachments.find(item => item.id === "big-bin");
  const gotBinBytes = new Uint8Array(await page.attachmentBlob(gotBin).arrayBuffer());
  assert.deepEqual(gotBinBytes, binBytes);

  const gotText = backup.attachments.find(item => item.id === "big-text");
  assert.equal(gotText.data, "");
  assert.match(gotText.rawData, /^data:text\/plain;base64,/);
  const gotTextBytes = new Uint8Array(await page.attachmentBlob(gotText).arrayBuffer());
  assert.deepEqual(gotTextBytes, textBytes);

  assert.match(notes.at(-1).text, /含 2 件附件原件/);
  assert.match(notes.at(-1).text, /1 件附件原件未能取到：cold-only-1/);
  assert.equal(notes.at(-1).duration, 8000);
});

test("20-backup readBackup：流式分块倒扫标记并跨块解析附件（含转义、中文、空数组与截断校验）", async () => {
  const f = load(["readBackup"]);
  const att1 = { id: "a1", name: '甲"乙\\丙.txt', kind: "text", data: "你好世界" };
  const att2 = { id: "a2", name: "b.bin", kind: "file", data: "data:application/octet-stream;base64,AAEC" };
  const head = JSON.stringify({ version: 6, conversations: [{ id: "c1", messages: [] }] }).slice(0, -1);
  const whole = `${head},"attachments":[${JSON.stringify(att1)},${JSON.stringify(att2)}]}`;
  const file = new Blob([whole], { type: "application/json" });

  // 用极小 chunkSize 迫使标记与每个对象都跨块
  for (const chunkSize of [7, 13, 31]) {
    const res = await f.readBackup(file, 0, chunkSize);
    assert.equal(res.data.version, 6);
    assert.equal(res.data.attachments, true);
    const got = [];
    for await (const item of res.attachments) got.push(item);
    assert.deepEqual(got, [att1, att2]);
  }

  // 空数组
  const emptyRes = await f.readBackup(new Blob([`${head},"attachments":[]  }`]), 0, 5);
  const emptyGot = [];
  for await (const item of emptyRes.attachments) emptyGot.push(item);
  assert.deepEqual(emptyGot, []);

  // 尾部截断
  const cutRes = await f.readBackup(new Blob([`${head},"attachments":[${JSON.stringify(att1)}]`]), 0, 9);
  const cutGot = [];
  await assert.rejects(
    async () => {
      for await (const item of cutRes.attachments) cutGot.push(item);
    },
    error => error.code === "truncated"
  );
  assert.deepEqual(cutGot, [att1]);
});

test("20-backup importData：专司配置开启时提示未恢复（中英文一致）", async t => {
  globalThis.YAN_EN = EN;
  t.after(() => delete globalThis.YAN_EN);
  const notes = [];
  const f = load([
    "importData",
    "t",
    `doc: () => document`,
    `setup: notes => {
      bootstrap.store = { root: "A" };
      bootstrap.work = { files: "A/files" };
      store.conversations = [];
      store.profiles = [];
      store.settings.groups = [];
      store.settings.presets = [];
      store.settings.mcpServers = {};
      store.drafts = {};
      store.memory = { items: [] };
      render = () => {};
      renderSettings = () => {};
      flushImportedConversations = async () => [];
      toast = text => notes.push(text);
    }`
  ]);
  const origQuery = f.doc().querySelector;
  f.doc().querySelector = () => ({ classList: { contains: () => true } });
  t.after(() => {
    f.doc().querySelector = origQuery;
  });
  f.setup(notes);
  const payload = JSON.stringify({
    version: 6,
    conversations: [],
    profiles: [],
    settings: { dutyReview: { on: true }, dutyImage: { on: true } },
    memory: { items: [] },
    drafts: {}
  });
  await f.importData(new Blob([payload], { type: "application/json" }));
  assert.equal(notes.at(-1), "Role settings (Review, Images) were not restored from the backup; please configure them manually");
});

test("04-markdown：fetchRemoteShot 先 tr 翻译完整错误信息再截断", async t => {
  globalThis.YAN_EN = {
    ...EN,
    这是一条故意超过二十八个字符用于验证先翻译再截断的错误信息: "Translated long error message beyond twenty-eight chars"
  };
  t.after(() => delete globalThis.YAN_EN);
  const f = load([
    "fetchRemoteShot",
    "remoteShotTrouble",
    `setup: () => {
      refreshRemoteShots = () => {};
      bridge = async () => {
        throw Error("这是一条故意超过二十八个字符用于验证先翻译再截断的错误信息");
      };
    }`
  ]);
  f.setup();
  await f.fetchRemoteShot("https://example.com/a.png");
  assert.equal(f.remoteShotTrouble.get("https://example.com/a.png"), "Translated long error messag");
});

test("10-models：querySelector 选择器对 profileId / dutyId 使用 CSS.escape", async t => {
  const escaped = [];
  const f = load([
    "endpointCardRequest",
    "store",
    `doc: () => document`,
    `setup: escaped => {
      store.profiles = [{ id: 'p"1]x', model: "m", api: "openai", baseUrl: "https://example.com/v1" }];
      dutyOf = () => store.settings.dutyReview;
      CSS = {
        escape: value => {
          escaped.push(String(value));
          return "ESC_" + String(value).replace(/[^a-zA-Z0-9]/g, "_");
        }
      };
    }`
  ]);
  const origQuery = f.doc().querySelector;
  f.doc().querySelector = selector => ({ selector });
  t.after(() => {
    f.doc().querySelector = origQuery;
  });
  f.setup(escaped);
  const res = f.endpointCardRequest({ dataset: { profileCard: 'p"1]x' } });
  assert.equal(res.current().selector, '[data-profile-card="ESC_p_1_x"]');
  const dutyRes = f.endpointCardRequest({ dataset: { duty: 'review"x' } });
  assert.equal(dutyRes.current().selector, '[data-duty="ESC_review_x"]');
  assert.deepEqual(escaped, ['p"1]x', 'review"x']);
  const modelsSrc = readSrc("src/17-settings/10-models.js");
  assert.equal(modelsSrc.match(/data-profile-card="\$\{CSS\.escape\(/g)?.length, 4);
});

test("26-stage：onRootReset 清理 stage.markTree、stage.markTreeAt 与 stage.usedBy", () => {
  const f = load(["stage", "resetRootScope", "bootstrap"]);
  f.bootstrap.store = { root: "A" };
  f.stage.markTree = [{ id: "1" }];
  f.stage.markTreeAt = 12345;
  f.stage.usedBy.add("c1");
  f.bootstrap.store = { root: "B" };
  f.resetRootScope();
  assert.equal(f.stage.markTree, null);
  assert.equal(f.stage.markTreeAt, 0);
  assert.equal(f.stage.usedBy.size, 0);
});

test("60-work/40-actions：workDeletePath 换根后吞掉旧根错误 toast", async () => {
  const notes = [];
  const f = load([
    "workDeletePath",
    "work",
    `setup: notes => {
      work.root = "A";
      work.rootRev = 1;
      askConfirm = async () => true;
      toast = text => notes.push(text);
      bridge = async () => {
        work.root = "B";
        work.rootRev = 2;
        throw Error("stale failure");
      };
    }`
  ]);
  f.setup(notes);
  await f.workDeletePath("A/a.txt", false);
  assert.deepEqual(notes, []);
});

test("11-compute：run_js 对非字符串 code 返回空代码提示而不抛错", async () => {
  const { TOOLS } = load(["TOOLS"]);
  for (const code of [undefined, null, 123, {}]) {
    const step = { id: "s1", name: "run_js" };
    const result = await TOOLS.get("run_js").run(step, { code }, { signal: new AbortController().signal });
    assert.equal(result.ok, false);
    assert.equal(result.display, "代码为空");
    assert.equal(step.code, "");
  }
});

test("20-helper：renderHelperPanel 在内容未长高时不抢滚至底部，长高后照常跟随", () => {
  const stage = { scrollTop: 326, scrollHeight: 800, clientHeight: 400 };
  const host = { children: [{ dataset: { run: "r1" }, firstElementChild: {}, children: [{}, {}], lastElementChild: {} }], innerHTML: "" };
  const title = { textContent: "甲" };
  const nav = { dataset: { key: "1/1" }, innerHTML: "" };
  const modal = { dataset: {} };
  const els = {
    "#helperScroll": stage,
    "#helperPanelBody": host,
    "#helperTitle": title,
    "#helperNav": nav,
    "#helperModal": modal,
    "#helperPanelSub": { textContent: "" }
  };
  let nextHeight = 800;
  const f = load([
    "renderHelperPanel",
    `setup: (els, getNextHeight) => {
      document.querySelector = s => els[s] || null;
      helperPanelOpen = () => true;
      const run = { id: "r1", title: "甲", status: "running", sub: { id: "s1", status: "streaming", steps: [], content: "a", reasoning: "" } };
      openHelperRuns = () => [run];
      helperLatestRuns = () => [run];
      helperKeyOpen = "s1";
      delegateSubState = () => ({ status: "running" });
      helperRunsMeta = () => "1s";
      rollText = () => {};
      isShown = () => false;
      paintHelperAsk = () => {};
      paintHelperTrail = () => {
        els["#helperScroll"].scrollHeight = getNextHeight();
      };
      helperFollow = true;
      helperScrollTop = 300;
      helperScrollRange = 400;
    }`
  ]);
  f.setup(els, () => nextHeight);
  // 模拟一次 350ms 计秒刷新：内容未长高，滚在距底 74px 处不能被拽回底部
  nextHeight = 800;
  f.renderHelperPanel(false);
  assert.equal(stage.scrollTop, 326);
  // 新内容抵达导致 scrollHeight 增长：恢复贴底跟随
  nextHeight = 860;
  f.renderHelperPanel(false);
  assert.equal(stage.scrollTop, 860);
});
