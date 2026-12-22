// 模型错误的共同契约：HTTP 包裹报错与 SSE 途中报错使用同一份机器码表。
// 已知具体 code 优先；不认识的 code 允许退回已知 type。未知码默认终止，不靠文案猜是否重试。
const MODEL_ERROR_STATUS = new Map([
  ["invalid_request_error", 400],
  ["authentication_error", 401],
  ["invalid_api_key", 401],
  ["insufficient_quota", 402],
  ["credit_balance_exhausted", 402],
  ["billing_error", 402],
  ["permission_error", 403],
  ["not_found_error", 404],
  ["model_not_found", 404],
  ["request_too_large", 413],
  ["rate_limit_error", 429],
  ["rate_limit_exceeded", 429],
  ["api_error", 500],
  ["server_error", 500],
  ["overloaded_error", 503],
  ["timeout_error", 504],
  ["slow_down", 429],
  ["server_is_overloaded", 503],
  ["service_unavailable_error", 503],
  ["organization_spend_limit_exceeded", 402],
  ["project_spend_limit_exceeded", 402],
  ["api_key_spend_limit_exceeded", 402],
  ["organization_usage_limit_exceeded", 402],
  ["enforced_spend_limit_reached", 402],
  ["context_length_exceeded", 400]
]);
/** @param {any} error */
function modelErrorCode(error) {
  const code = typeof error?.code === "string" ? error.code : "",
    type = typeof error?.type === "string" ? error.type : "";
  if (MODEL_ERROR_STATUS.has(code)) return code;
  if (MODEL_ERROR_STATUS.has(type)) return type;
  return code || type;
}
/** @param {any} error */
function modelErrorStatus(error) {
  const code = modelErrorCode(error);
  // 未带机器码的老式流报错仍走原有断流处理；包裹 HTTP 200 的调用者另给默认 400。
  return code ? (MODEL_ERROR_STATUS.get(code) ?? 400) : null;
}

// 桥接 require 与页面拼接使用同一份纯函数（同 line-ops.js）。
if (typeof module === "object" && module.exports) module.exports = { modelErrorCode, modelErrorStatus };
