// 2026-12-27 定期体检 PR 3 回归测试：前端委托边界、换根清理、原型键与配置共享
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("M8：PURIFY_OPTIONS 默认禁用任意 data-* 并保留渲染白名单", () => {
  const { PURIFY_OPTIONS } = load(["PURIFY_OPTIONS"]);
  assert.equal(PURIFY_OPTIONS.ALLOW_DATA_ATTR, false);
  for (const attr of ["data-tex", "data-display", "data-copy-code", "data-html-app", "data-app-restart", "data-work-expand"]) {
    assert.ok(PURIFY_OPTIONS.ADD_ATTR.includes(attr), `缺少白名单属性 ${attr}`);
  }
  assert.equal(PURIFY_OPTIONS.ADD_ATTR.includes("data-remove-attachment"), false);
  assert.equal(PURIFY_OPTIONS.ADD_ATTR.includes("data-work-save"), false);
});

test("M10：resetRootScope 隔离单个钩子异常并清理 bgWatches 与 mcp 状态", () => {
  const app = load(["onRootReset", "resetRootScope", "bgWatches", "mcp", "bootstrap"]);
  const called = [];
  app.onRootReset(() => {
    called.push("thrower");
    throw Error("boom");
  });
  app.onRootReset(() => called.push("after"));
  const controller = new AbortController();
  app.bgWatches.set("step_1", controller);
  app.mcp.key = "old-key";
  app.mcp.servers = { demo: { ok: true, tools: [] } };
  app.bootstrap.store = { root: "B" };
  app.resetRootScope();
  assert.deepEqual(called, ["thrower", "after"]);
  assert.equal(controller.signal.aborted, true);
  assert.equal(app.bgWatches.size, 0);
  assert.equal(app.mcp.key, "");
  assert.deepEqual(app.mcp.servers, {});
});

test("M11：normalizeDrafts 跳过 __proto__ / constructor / prototype", () => {
  const { normalizeDrafts } = load(["normalizeDrafts"]);
  const raw = JSON.parse('{"__proto__":{"text":"x"},"constructor":{"text":"y"},"prototype":{"text":"z"},"chat1":{"text":"ok"}}');
  const out = normalizeDrafts(raw);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(Object.hasOwn(out, "constructor"), false);
  assert.equal(Object.hasOwn(out, "prototype"), false);
  assert.equal(out.chat1?.text, "ok");
});

test("定期整理：模型卡与专司卡共用 API_LABELS 与 apiProtocolHint", () => {
  const { API_LABELS, apiProtocolHint } = load(["API_LABELS", "apiProtocolHint"]);
  assert.equal(API_LABELS.openai(), "OpenAI 兼容");
  assert.equal(API_LABELS.anthropic(), "Anthropic");
  assert.equal(apiProtocolHint("anthropic"), "Messages API");
  assert.equal(apiProtocolHint("openai"), "chat/completions");
});

test("游目：stageMarkDo 等 disposeBrowserContext 落定后再移出 helperCtxs", async () => {
  let releaseDispose = () => {};
  let disposeCalled = false;
  let sender = async () => ({});
  const app = load([
    "stage",
    "stageMarkDo",
    `setup: fn => {
      stageInsideUrl = () => "edge://favorites";
      stageRenderMarkBtn = () => {};
      stageSend = (...args) => fn(...args);
    }`
  ]);
  app.setup((...args) => sender(...args));

  const disposeReady = new Promise(resolve => {
    releaseDispose = resolve;
  });
  const ws = {};
  app.stage.ws = ws;
  sender = async method => {
    if (method === "Target.createBrowserContext") return { browserContextId: "ctx-1" };
    if (method === "Target.createTarget") return { targetId: "fav-1" };
    if (method === "Target.attachToTarget") return { sessionId: "sess-1" };
    if (method === "Runtime.evaluate") return { result: { value: [{ id: "1" }, { id: "2" }] } };
    if (method === "Target.disposeBrowserContext") {
      disposeCalled = true;
      await disposeReady;
      return {};
    }
    throw Error(`unexpected method: ${method}`);
  };
  await app.stageMarkDo('bm("getTree")');
  assert.equal(disposeCalled, true);
  assert.equal(app.stage.helperCtxs.has("ctx-1"), true);
  releaseDispose();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.stage.helperCtxs.has("ctx-1"), false);

  // 断连重连换了 ws 后，旧 dispose 回调不得清掉新连接里的同 id 上下文
  let releaseDispose2 = () => {};
  const disposeReady2 = new Promise(resolve => {
    releaseDispose2 = resolve;
  });
  const ws2 = {};
  sender = async method => {
    if (method === "Target.createBrowserContext") return { browserContextId: "ctx-2" };
    if (method === "Target.createTarget") return { targetId: "fav-2" };
    if (method === "Target.attachToTarget") return { sessionId: "sess-2" };
    if (method === "Runtime.evaluate") return { result: { value: [{ id: "1" }, { id: "2" }] } };
    if (method === "Target.disposeBrowserContext") {
      await disposeReady2;
      return {};
    }
    throw Error(`unexpected method: ${method}`);
  };
  await app.stageMarkDo('bm("getTree")');
  app.stage.ws = ws2;
  app.stage.helperCtxs.add("ctx-2");
  releaseDispose2();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.stage.helperCtxs.has("ctx-2"), true);
});
