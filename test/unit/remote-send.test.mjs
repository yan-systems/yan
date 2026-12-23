// 远程来信走真备寄、认领、入册；只在桥接、落盘、绘制和模型处截住。
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

function page() {
  const f = load([
    "receiveRemoteLetter",
    "store",
    "bootstrap",
    "leaseHold",
    "leaseScopes",
    "leaseClaims",
    "claimConversation",
    "remoteBusy",
    "requestJobs",
    "crews",
    "rewinding",
    "tailKey",
    "pendingAttachments",
    "preparingNow: () => sendPreparing",
    "quote: () => (pendingQuote = { text: '原引文' })",
    "edit: () => (editingMessageId = 'u')",
    "leave: () => (view = 'library')",
    "failStart: () => { newAssistant = () => { throw Error('未入册'); }; }",
    `setup: (p, request) => {
      bootstrap.store = { root: 'store' };
      bootstrap.work = { chats: 'chats' };
      store.conversations = [p.c]; currentId = p.c.id;
      store.drafts = {}; store.profiles = [p.profile];
      document = { ...document, querySelector: selector => selector === '#chatInput' ? p.input : null };
      bridge = request;
      saveStore = () => p.saved.push(p.c.messages.slice());
      renderConversation = () => p.drawn++;
      render = () => p.fullRender++;
      toast = () => {};
      runStreamReply = (...args) => { p.replies.push(args); return new Promise(() => {}); };
    }`
  ]);
  const p = {
    c: { id: "c", workdir: "E:/work", profileId: "p", messages: [{ id: "u", role: "user", content: "原问" }] },
    profile: { id: "p", name: "本机模型" },
    live: true,
    writes: [],
    input: {
      get value() {
        return p.typed || "";
      },
      set value(value) {
        p.writes.push(value);
      }
    },
    calls: [],
    saved: [],
    replies: [],
    drawn: 0,
    fullRender: 0,
    send: (text = "来信") => f.receiveRemoteLetter(p.c, text, () => p.live),
    f
  };
  f.setup(p, async (path, body) => {
    p.calls.push([path, body]);
    if (path === "/api/work/prepare") {
      await p.prepare?.();
      return { workdir: body.workdir };
    }
    if (body.claim) return (await p.claim?.()) ?? { busy: [] };
    p.posted?.(body);
    return { busy: [] };
  });
  return p;
}

function untouched(p) {
  assert.deepEqual(p.c.messages, [{ id: "u", role: "user", content: "原问" }]);
  assert.deepEqual(p.replies, []);
  assert.deepEqual(p.saved, []);
  assert.deepEqual(p.writes, []);
  assert.equal(p.f.preparingNow(), false);
}

test("来信：认领后才入册，交给原作答链即回 ok，不等模型，也不重置输入框", async () => {
  const p = page(),
    text = "  来信\n第二行  ";
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  p.claim = () => {
    entered.resolve();
    return gate.promise;
  };
  const sent = p.send(text);
  await entered.promise;
  assert.equal(await p.send("另一封"), "busy");
  assert.equal(p.f.preparingNow(), true);
  assert.equal(p.c.messages.length, 1);
  gate.resolve({ busy: [] });
  assert.equal(await sent, "ok");
  assert.deepEqual(
    p.calls.map(([path]) => path),
    ["/api/work/prepare", "/api/chats/lease"]
  );
  assert.equal(p.calls[1][1].claim, "c");
  assert.equal(p.f.leaseHold.has("c"), true);
  const [, user, assistant] = p.c.messages;
  assert.equal(user.role, "user");
  assert.equal(user.content, text);
  assert.deepEqual(user.attachments, []);
  assert.equal(user.quote, undefined);
  assert.equal(assistant.status, "streaming");
  assert.deepEqual(p.saved, [p.c.messages]);
  assert.deepEqual(p.replies[0].slice(0, 3), [p.c, assistant, p.profile]);
  assert.equal(p.drawn, 1);
  assert.equal(p.fullRender, 0);
  assert.deepEqual(p.writes, []);
  assert.equal(p.f.preparingNow(), false);
  assert.equal(await p.send(), "busy");
});

const drafts = [
  p => (p.typed = " "),
  p => p.f.pendingAttachments.push({ id: "附件" }),
  p => p.f.quote(),
  p => p.f.edit(),
  p => (p.f.store.drafts.c = { text: "共享稿" }),
  p => (p.f.store.drafts.c = { attachments: [{ id: "共享附件" }] }),
  p => (p.f.store.drafts.c = { quote: { text: "共享引文" } }),
  p => (p.f.store.drafts[p.f.tailKey("c")] = { text: "本页续稿" }),
  p => (p.f.store.drafts["tail:c"] = { text: "旧续稿" })
];
for (const [when, calls] of [
  ["收信前", 0],
  ["准备目录时", 1],
  ["认领时", 3]
])
  test(`来信：${when}有电脑稿、件、引文或改问，原样留下，不寄`, async () => {
    for (const change of drafts) {
      const p = page();
      let snapshot;
      const put = () => {
        change(p);
        snapshot = structuredClone(p.f.store.drafts);
      };
      if (!calls) put();
      else if (calls === 1) p.prepare = put;
      else p.claim = put;
      assert.equal(await p.send(), "draft", String(change));
      untouched(p);
      assert.deepEqual(p.f.store.drafts, snapshot);
      assert.equal(p.calls.length, calls);
      assert.equal(p.f.leaseHold.has("c"), false);
      if (calls === 3) assert.deepEqual(p.calls[2][1].ids, []);
    }
  });

test("来信：目录准备时撤销、换页、同号换对象或已有作答，不再认领", async () => {
  for (const [status, change] of [
    ["denied", p => (p.live = false)],
    ["denied", p => p.f.leave()],
    ["denied", p => (p.f.store.conversations = [{ ...p.c }])],
    ["busy", p => p.f.requestJobs.set("c", {})],
    ["busy", p => p.f.crews.set("c", new Map())],
    ["busy", p => p.f.remoteBusy.add("c")],
    ["busy", p => p.f.leaseClaims.set("c", Promise.resolve(true))]
  ]) {
    const p = page();
    p.prepare = () => change(p);
    assert.equal(await p.send(), status);
    untouched(p);
    assert.equal(
      p.calls.some(([, body]) => body.claim),
      false
    );
  }
});

test("来信：认领途中失效、模型不可用或退回相交目录，归还新领的，不撤另一段的租约", async () => {
  for (const [status, change] of [
    ["denied", p => (p.live = false)],
    ["denied", p => p.f.leave()],
    ["denied", p => (p.f.store.conversations = [])],
    ["denied", p => (p.f.store.profiles = [])],
    ["denied", p => (p.profile.tools = false)],
    ["denied", p => (p.profile.model = "另一个模型")],
    ["denied", p => (p.profile.baseUrl = "https://other.invalid")],
    ["denied", p => Object.assign(p.profile, { quota: "1k", usedTokens: 1000 })],
    ["busy", p => p.f.rewinding.add("other")],
    ["unknown", p => p.f.failStart()]
  ]) {
    const p = page();
    p.f.store.conversations.push({ id: "other", workdir: "E:/work/sub" });
    p.f.requestJobs.set("other", {});
    p.claim = () => {
      change(p);
    };
    assert.equal(await p.send(), status, String(change));
    untouched(p);
    assert.deepEqual(p.calls.at(-1)[1].ids, ["other"]);
    assert.equal(p.f.leaseScopes.has("c"), false);
  }
});

test("来信：撤销不归还备寄前已持有的租约", async () => {
  const p = page();
  assert.equal(await p.f.claimConversation("c"), true);
  p.claim = () => {
    p.live = false;
  };
  assert.equal(await p.send(), "denied");
  untouched(p);
  assert.equal(p.f.leaseHold.has("c"), true);
  assert.deepEqual(
    p.calls.map(([, body]) => body.claim),
    ["c", undefined, "c"]
  );
});

test("来信：认领期间同一段已有新问落定，即使作业已撤也不接着寄", async () => {
  const p = page(),
    next = { id: "new", role: "user", content: "电脑新问" };
  p.claim = () => {
    p.c.messages.push(next);
  };
  assert.equal(await p.send(), "denied");
  assert.equal(p.c.messages.pop(), next);
  untouched(p);
  assert.equal(p.f.leaseHold.has("c"), false);
});

test("来信：撤销时另一段也在认领，等它领完再报到归还，不能让清单越过它", async () => {
  const p = page(),
    gate = Promise.withResolvers();
  let other;
  p.claim = () => {
    p.live = false;
    p.claim = () => gate.promise;
    other = p.f.claimConversation("other");
  };
  assert.equal(await p.send(), "denied");
  untouched(p);
  assert.equal(
    p.calls.some(([, body]) => body.ids && !body.claim),
    false
  );
  const posted = Promise.withResolvers();
  p.posted = posted.resolve;
  // 页面定时器在夹具里不保活，等真正报到，不按时间猜它报了没有。
  const timeout = setTimeout(() => posted.reject(Error("未归还")), 3000);
  try {
    gate.resolve({ busy: [] });
    assert.equal(await other, true);
    // 不用 JobMap.set，它会自己催一次报到，掩盖来信漏还。
    Map.prototype.set.call(p.f.requestJobs, "other", {});
    assert.deepEqual((await posted.promise).ids, ["other"]);
    assert.equal(p.f.leaseHold.has("c"), false);
  } finally {
    clearTimeout(timeout);
  }
});

test("来信：认领中本页另起作答，不寄也不替作答松手", async () => {
  const p = page();
  p.claim = () => {
    p.f.requestJobs.set("c", {});
  };
  assert.equal(await p.send(), "busy");
  untouched(p);
  assert.equal(p.f.leaseHold.has("c"), true);
  assert.ok(p.calls.every(([, body]) => !body.ids || body.ids.includes("c")));
});

test("来信：别页占用、目录冲突、空回执、认领出错都不作数", async () => {
  for (const [status, reply] of [
    ["busy", { busy: ["c"] }],
    ["denied", { busy: [], blocked: true }],
    ["denied", {}],
    ["denied", Error()]
  ]) {
    const p = page();
    p.claim = () => {
      if (reply instanceof Error) throw reply;
      return reply;
    };
    assert.equal(await p.send(), status);
    untouched(p);
    assert.equal(p.f.leaseHold.has("c"), false);
  }
});

test("来信：无效文字、失效授权、离线免认领和旁注在答，均不动手", async () => {
  const p = page();
  for (const text of [null, " \n", "字".repeat(1366)]) assert.equal(await p.send(text), "denied");
  p.live = false;
  assert.equal(await p.send(), "denied");
  p.live = true;
  p.f.bootstrap.work.chats = "";
  assert.equal(await p.send(), "denied");
  p.f.bootstrap.work.chats = "chats";
  p.f.requestJobs.set("side:1", { conversationId: "c" });
  assert.equal(await p.send(), "busy");
  untouched(p);
  assert.equal(
    p.calls.some(([, body]) => body.claim || body.workdir),
    false
  );
});
