// 已收到结束标志（[DONE] 或 finish_reason）之后连接再断：答复其实已经写完，不当成断头去续写。
// 豁免只加在 pump 上，结束标志、finishFault 的判断照走——长度截断、被拦下、无结束标志的 EOF 照旧报错
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const event = (delta = {}, finish_reason = null, extra = {}) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason }], ...extra })}\n\n`;
const done = "data: [DONE]\n\n";
const sse = wire => new Response(wire, { headers: { "content-type": "text/event-stream" } });
/** 送完这几帧之后连接报错（controller.error）：读到的字都在，下一块读不出来 */
const broken = (wire, error) => {
  const chunk = new TextEncoder().encode(wire);
  return new Response(
    new ReadableStream({
      start: controller => controller.enqueue(chunk),
      pull: controller => controller.error(error)
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
};
const failure = (message, name = "Error") => Object.assign(Error(message), { name });
const aborted = () => failure("已停止", "AbortError");
/** 送完这几帧之后流还开着（不结束、不报错）：吞掉错误之后有没有把 reader 收掉，就看底层流的 cancel 被没被调到 */
const held = wire => {
  let cancelled = 0;
  const chunk = new TextEncoder().encode(wire);
  const response = new Response(
    new ReadableStream({
      start: controller => controller.enqueue(chunk),
      cancel: () => void cancelled++
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
  return { response, cancelled: () => cancelled };
};

function setup() {
  const f = load([
    "readSse",
    `setup: () => {
      document.documentElement.dataset.inkMotion = 'off';
      document.hidden = true;
      saveStoreSoon = saveStore = paintMessage = syncJumpBottom = scrollBottom = () => {};
    }`
  ]);
  f.setup();
  return f;
}

/** 读一份流，把结果（写成收尾 / 抛了什么）一并交回 */
async function read(f, response) {
  const target = { id: "a", role: "assistant", content: "" };
  const outcome = await f.readSse(response, target).then(
    () => ({ ok: true }),
    error => ({ ok: false, error })
  );
  return { target, ...outcome };
}

test("stop 结束块之后来一个错误事件：照常收尾，不报错", async () => {
  const f = setup();
  for (const terminal of [event({}, "stop"), done]) {
    const { target, ok, error } = await read(
      f,
      sse(event({ content: "写完了" }) + terminal + 'data: {"error":{"message":"上游掐线"}}\n\n')
    );
    assert.equal(ok, true, error?.message);
    assert.equal(target.content, "写完了");
  }
});

test("stop 结束块之后连接报错（controller.error）：照常收尾，不报错", async () => {
  const f = setup();
  const { target, ok, error } = await read(f, broken(event({ content: "写完了" }, "stop"), failure("网络断了")));
  assert.equal(ok, true, error?.message);
  assert.equal(target.content, "写完了");
});

test("stop 结束块之后来错误事件、流还开着：照常收尾，并把底层流取消掉", async () => {
  const f = setup();
  const wire = held(event({ content: "写完了" }, "stop") + 'data: {"error":{"message":"上游掐线"}}\n\n');
  const { target, ok, error } = await read(f, wire.response);
  assert.equal(ok, true, error?.message);
  assert.equal(target.content, "写完了");
  // 不取消就没人再读：桥接那头会替一个没人读的流一直转发，走总线时也撤不下 busJobs
  assert.equal(wire.cancelled(), 1);
});

test("length 即使带 DONE 仍报长度上限，被拦下的仍报被拦", async () => {
  const f = setup();
  let cut = await read(f, sse(event({ content: "半截" }, "length") + done));
  assert.equal(cut.ok, false);
  assert.match(cut.error.message, /长度上限/);
  assert.equal(cut.error.finish, "length");
  assert.equal(cut.target.content, "半截");
  // 结束块之后连接才断，也不改变「写到上限」这个判断
  cut = await read(f, broken(event({ content: "半截" }, "length") + done, failure("网络断了")));
  assert.equal(cut.ok, false);
  assert.match(cut.error.message, /长度上限/);
  const refused = await read(f, sse(event({ content: "说不出口" }, "content_filter") + done));
  assert.equal(refused.ok, false);
  assert.match(refused.error.message, /拦下/);
});

test("没有结束标志的 EOF 仍报未发送结束标志，途中断线仍按中断报出", async () => {
  const f = setup();
  const eof = await read(f, sse(event({ content: "半句话" })));
  assert.equal(eof.ok, false);
  assert.match(eof.error.message, /未发送结束标志/);
  assert.equal(eof.target.content, "半句话");
  const cutMidway = await read(f, broken(event({ content: "半句话" }), failure("网络断了")));
  assert.equal(cutMidway.ok, false);
  assert.equal(cutMidway.error.message, "网络断了");
  assert.equal(cutMidway.target.content, "半句话");
});

test("[DONE] 到了就不再等上游关连接：收尾并取消底层流", { timeout: 3000 }, async () => {
  const f = setup();
  const wire = held(event({ content: "写完了" }) + done);
  const started = Date.now();
  const { target, ok, error } = await read(f, wire.response);
  assert.equal(ok, true, error?.message);
  assert.equal(target.content, "写完了");
  assert.ok(Date.now() - started < 1000, "上游不关连接时不该挂到静默超时");
  assert.equal(wire.cancelled(), 1, "退出读取后要把底层流收掉");
});

test("finish_reason 之后才到的 usage 仍读到，到 [DONE] 才退出读取", { timeout: 3000 }, async () => {
  const f = setup();
  // 分块送：finish_reason、usage、[DONE] 各是一块，之后流仍开着（上游不关连接）
  const encoder = new TextEncoder();
  let cancelled = 0,
    at = 0;
  const wire = [event({ content: "写完了" }, "stop"), `data: {"choices":[],"usage":{"total_tokens":77}}\n\n`, done];
  const response = new Response(
    new ReadableStream({
      pull: controller => {
        if (at < wire.length) controller.enqueue(encoder.encode(wire[at++]));
      },
      cancel: () => void cancelled++
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
  const { target, ok, error } = await read(f, response);
  assert.equal(ok, true, error?.message);
  assert.equal(target.content, "写完了");
  assert.equal(target.usage?.total_tokens, 77, "带 include_usage 时用量块在 finish_reason 之后");
  assert.equal(cancelled, 1, "到 [DONE] 才退出，并把底层流收掉");
});

test("用户按停（AbortError）照旧抛出", async () => {
  const f = setup();
  // 收到 [DONE] 之后不再往下读（见 pump 的收尾），那一种的按停由上层 streamReply 的 throwIfAborted 兜住；
  // 这里覆盖还会继续读的两种：空流，与写到半句就断
  for (const wire of ["", event({ content: "写了半句" })]) {
    const { ok, error } = await read(f, broken(wire, aborted()));
    assert.equal(ok, false);
    assert.equal(error.name, "AbortError");
  }
});

test("[DONE] 之后底层流再被中止：已在结束标志处收尾，不再读、也不报错", async () => {
  const f = setup();
  const { target, ok, error } = await read(f, broken(event({ content: "写完了" }) + done, aborted()));
  assert.equal(ok, true, error?.message);
  assert.equal(target.content, "写完了");
});

test("finish_reason 之后不发 DONE、持续心跳：绝对宽限结束，仍保留较晚才到的用量", { timeout: 9000 }, async () => {
  const f = setup();
  const encoder = new TextEncoder();
  let cancelled = 0,
    heartbeat,
    usage;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(event({ content: "写完了" }, "stop")));
        heartbeat = setInterval(() => controller.enqueue(encoder.encode(": heartbeat\n\n")), 100);
        usage = setTimeout(() => controller.enqueue(encoder.encode('data: {"choices":[],"usage":{"total_tokens":77}}\n\n')), 4000);
      },
      cancel() {
        clearInterval(heartbeat);
        clearTimeout(usage);
        cancelled++;
      }
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
  const started = Date.now();
  try {
    const { target, ok, error } = await read(f, response);
    assert.equal(ok, true, error?.message);
    assert.equal(target.content, "写完了");
    assert.equal(target.usage?.total_tokens, 77, "宽限内晚到的 usage 也要记下");
    assert.equal(cancelled, 1);
    assert.ok(Date.now() - started < 8000, "心跳不重置宽限");
  } finally {
    clearInterval(heartbeat);
    clearTimeout(usage);
  }
});

test("无 DONE 的终止原因保持其语义；完整工具调用可照常收尾", { timeout: 9000 }, async () => {
  const cases = [
    ["length", "length", {}],
    ["context_length", "context_length", {}],
    ["abort", "abort", {}],
    ["tool_calls", null, { tool_calls: [{ index: 0, id: "call_x", function: { name: "probe", arguments: '{"x":1}' } }] }]
  ];
  // harness 的页面定时器 unref；这里维持测试进程直到静默流的绝对宽限结束。
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await Promise.all(
      cases.map(async ([reason, fault, delta]) => {
        const f = setup();
        const wire = held(event(delta, reason));
        const { ok, error, target } = await read(f, wire.response);
        assert.equal(ok, !fault);
        if (fault) assert.equal(error.finish, fault);
        else assert.equal(target.toolCalls[0].arguments, '{"x":1}');
        assert.equal(wire.cancelled(), 1);
      })
    );
  } finally {
    clearInterval(keepAlive);
  }
});

test("finish_reason 宽限期用户按停：AbortError 不能吞掉", async () => {
  const f = setup();
  let timer;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(event({ content: "写完了" }, "stop")));
        timer = setTimeout(() => controller.error(aborted()), 30);
      },
      cancel() {
        clearTimeout(timer);
      }
    })
  );
  try {
    const { ok, error } = await read(f, response);
    assert.equal(ok, false);
    assert.equal(error.name, "AbortError");
  } finally {
    clearTimeout(timer);
  }
});
