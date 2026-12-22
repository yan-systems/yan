import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

test("模型错误机器码：桥接与页面共用一份识别优先级", () => {
  const bridge = createRequire(import.meta.url)("../../src/00-model-error.js"),
    page = load(["modelErrorCode", "modelErrorStatus"]);
  for (const [error, code, status] of [
    [{ code: "slow_down", type: "invalid_request_error" }, "slow_down", 429],
    [{ code: "server_is_overloaded", type: "invalid_request_error" }, "server_is_overloaded", 503],
    [{ type: "service_unavailable_error" }, "service_unavailable_error", 503],
    [{ code: "new_specific_detail", type: "server_error" }, "server_error", 500],
    [{ code: "insufficient_quota", type: "rate_limit_error" }, "insufficient_quota", 402],
    [{ code: "context_length_exceeded", type: "invalid_request_error" }, "context_length_exceeded", 400],
    [{ type: "unknown_future_error" }, "unknown_future_error", 400],
    [{ message: "legacy" }, "", null]
  ]) {
    for (const client of [bridge, page]) {
      assert.equal(client.modelErrorCode(error), code);
      assert.equal(client.modelErrorStatus(error), status);
    }
  }
});
