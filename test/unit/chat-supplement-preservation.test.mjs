import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("补言重放异常时只恢复未递送项，并保留期间新到的补言", async () => {
  const f = load(["deliverSupplements", "TOOLS"]);
  const first = { report: "先到" },
    bad = { report: "失败", note: { name: "relay_note", status: "running" } },
    last = { report: "后来" },
    fresh = { report: "异步到达" },
    job = { queue: [first, bad, last] },
    history = [];
  f.TOOLS.get("relay_note").replay = async () => {
    job.queue.push(fresh);
    throw Error("重放失败");
  };
  await assert.rejects(f.deliverSupplements(job, history, 100, { content: "" }), /重放失败/);
  assert.deepEqual(history, [{ role: "user", content: "先到" }]);
  assert.deepEqual(job.queue, [bad, last, fresh]);
  assert.equal(bad.note.status, "running");
});

test("未递送的多份引文回到草稿时均保留", () => {
  const f = load([
    "settleSupplements",
    "draftKey",
    "drafts: () => store.drafts",
    `setup: c => {
      store = { settings: {}, conversations: [c], drafts: {} };
      toast = restoreDraft = () => {};
    }`
  ]);
  const assistant = { id: "a", status: "stopped", steps: [{ id: "n1" }, { id: "n2" }] },
    c = { id: "c", messages: [assistant] };
  f.setup(c);
  const job = {
    queue: [
      { user: { content: "改一", quote: { text: "引文一" } }, step: { id: "n1" } },
      { user: { content: "改二", quote: { text: "引文二" } }, step: { id: "n2" } }
    ]
  };
  f.settleSupplements(c, assistant, job, {});
  const draft = f.drafts()[f.draftKey("c")];
  assert.match(draft.text, /> 引文一\n\n改一/);
  assert.match(draft.text, /> 引文二\n\n改二/);
});

for (const forced of [false, true]) {
  test(`补言${forced ? "立即递送保留尾字" : "自然落点仍裁掉尾字"}`, async () => {
    const f = load([
      "createRoundInbox",
      "newTally",
      "runRounds",
      `install: (inbox, forced) => {
        requestJob = () => inbox;
        readReply = async (_p, _h, _signal, _o, target, _r, open) => {
          open();
          if (inbox.queue.length) {
            target.content = "一句。尾字";
            if (forced) sendSupplementNow();
            else inbox.round.abort();
            throw new DOMException("已停止", "AbortError");
          }
          target.content += "续写";
        };
        deliverSupplements = async job => { job.queue = []; };
        spendTokens = renderQuota = () => {};
      }`
    ]);
    const inbox = f.createRoundInbox(),
      target = { id: "a", content: "" },
      history = [{ role: "user", content: "问" }];
    inbox.queue.push({ user: { content: "补言" } });
    f.install(inbox, forced);
    await f.runRounds(target, history, {
      profile: { id: "p" },
      conversation: { id: "c" },
      host: target,
      signal: inbox.controller.signal,
      overrides: { tools: null },
      tally: f.newTally(),
      inbox
    });
    assert.equal(history[1].content, forced ? "一句。尾字" : "一句。");
    assert.equal(target.content, forced ? "一句。尾字\n\n续写" : "一句。\n\n续写");
  });
}

test("断线续等（restFor）窗口里到的补言，续写的新一轮照样在句尾停下递上", async () => {
  const f = load([
    "createRoundInbox",
    "newTally",
    "runRounds",
    `install: ctx => {
      globalThis.__yanTicks = [];
      setInterval = fn => { globalThis.__yanTicks.push(fn); return globalThis.__yanTicks.length; };
      clearInterval = id => { if (id) globalThis.__yanTicks[id - 1] = null; };
      globalThis.__yanTick = () => { for (const fn of [...globalThis.__yanTicks]) if (fn) fn(); };
      restFor = async () => {
        // 断线续等的窗口里补言到了：进收件口，并像 sendSupplement 那样挂上 watchSteer——此刻 job.round 还是断掉的那一轮
        ctx.inbox.queue.push({ user: { content: "补言" }, step: { name: "user_note", status: "running" }, steer: true });
        watchSteer(ctx.inbox, ctx.target);
        globalThis.__yanTick();
        ctx.resumedOnce = true;
      };
      readReply = async (_p, _h, signal, _o, target) => {
        if (!ctx.resumedOnce) {
          target.content = "第一段写到一半。";
          throw Object.assign(Error("网络断了"), { midStream: true });
        }
        if (ctx.rounds++ > 0) {
          target.content += "收尾的一句。";
          return;
        }
        target.content += "续写的这一句。";
        globalThis.__yanTick();
        if (!signal.aborted) throw Error("新轮没人盯：补言要等到回合边界才递");
        throw Object.assign(Error("已停止"), { name: "AbortError" });
      };
      deliverSupplements = async job => { job.queue = []; };
      spendTokens = renderQuota = () => {};
    }`
  ]);
  const inbox = f.createRoundInbox(),
    target = { id: "a", content: "" },
    history = [{ role: "user", content: "问" }],
    ctx = { inbox, target, resumedOnce: false, rounds: 0 };
  f.install(ctx);
  try {
    await f.runRounds(target, history, {
      profile: { id: "p" },
      conversation: { id: "c" },
      host: target,
      signal: inbox.controller.signal,
      overrides: { tools: null },
      tally: f.newTally(),
      inbox
    });
  } finally {
    delete globalThis.__yanTicks;
    delete globalThis.__yanTick;
  }
  assert.ok(
    history.some(item => item.role === "assistant" && item.content === "续写的这一句。"),
    "新轮在句尾被停，已写的留下"
  );
  assert.match(target.content, /收尾的一句。$/);
});

test("落点认英文句号、省略号与收尾引号括号，不把小数点当句尾", () => {
  const { trimToBoundary } = load(["trimToBoundary"]);
  assert.equal(trimToBoundary("Hello. tail"), "Hello.");
  assert.equal(trimToBoundary('He said "Hi." tail'), 'He said "Hi."');
  assert.equal(trimToBoundary("(done.) tail"), "(done.)");
  assert.equal(trimToBoundary("好。”尾字"), "好。”");
  assert.equal(trimToBoundary("嗯…尾字"), "嗯…");
  assert.equal(trimToBoundary("圆周率 3.14 尾字"), "圆周率 3.14 尾字");
  assert.equal(trimToBoundary("版本 1.2.3 尾字"), "版本 1.2.3 尾字");
  assert.equal(trimToBoundary("价格 3."), "价格 3.");
});

test("补言等待的句尾认英文句号与收尾引号，不认小数点", () => {
  const f = load([
    "watchSteer",
    `setup: () => {
      setInterval = fn => {
        globalThis.__yanSteerTicks = fn;
        return 1;
      };
      clearInterval = () => {};
    }`
  ]);
  f.setup();
  try {
    const stops = content => {
      let aborted = false;
      const job = { steerTimer: 0, reading: true, round: { abort: () => (aborted = true) }, roundStart: 0 };
      f.watchSteer(job, { content });
      globalThis.__yanSteerTicks();
      return aborted;
    };
    assert.equal(stops("Hello."), true, "英文句号后应停下递补言");
    assert.equal(stops('He said "Hi."'), true);
    assert.equal(stops("好。”"), true);
    assert.equal(stops("嗯…"), true);
    assert.equal(stops("3.14"), false, "小数点不是句尾");
    assert.equal(stops("1."), false, "编号 1. 不是句尾");
    assert.equal(stops("Hello. tail"), false, "句号后还有未说完的字不停");
  } finally {
    delete globalThis.__yanSteerTicks;
  }
});

// An immediate steering request delivered while the failed round awaits recovery
// must reach the very next request, not wait for another generated sentence.
test("immediate supplement during reconnect reaches next request before more generation", async () => {
  const f = load([
    "createRoundInbox",
    "newTally",
    "runRounds",
    `install: ctx => {
      requestJob = () => ctx.inbox;
      setInterval = () => 1;
      clearInterval = () => {};
      restFor = async () => {
        ctx.inbox.queue.push({ user: { content: "URGENT" }, step: { name: "user_note", status: "running" }, steer: true });
        watchSteer(ctx.inbox, ctx.target);
        sendSupplementNow();
        ctx.oldRoundWasAborted = ctx.inbox.round.signal.aborted;
      };
      readReply = async (_p, history, signal, _o, target) => {
        ctx.requests.push(history.map(message => message.content));
        if (ctx.requests.length === 1) {
          target.content = "Old partial sentence";
          throw Object.assign(Error("Disconnected"), { midStream: true });
        }
        target.content += "continuation";
      };
      deliverSupplements = async (job, history) => {
        for (const item of job.queue) history.push({ role: "user", content: item.user.content });
        job.queue = [];
      };
      spendTokens = renderQuota = () => {};
    }`
  ]);
  const inbox = f.createRoundInbox(),
    target = { id: "a", content: "" },
    history = [{ role: "user", content: "Question" }],
    ctx = { inbox, target, requests: [] };
  f.install(ctx);
  await f.runRounds(target, history, {
    profile: { id: "p" },
    conversation: { id: "c" },
    host: target,
    signal: inbox.controller.signal,
    overrides: { tools: null },
    tally: f.newTally(),
    inbox
  });
  assert.ok(ctx.oldRoundWasAborted, "immediate click was received");
  assert.ok(ctx.requests[1].includes("URGENT"), JSON.stringify(ctx.requests));
  assert.equal(inbox.queue.length, 0);
  assert.match(target.content, /^Old partial sentence/);
});
