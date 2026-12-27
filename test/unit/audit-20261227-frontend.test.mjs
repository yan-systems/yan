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
