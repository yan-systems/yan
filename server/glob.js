// 言 · 桥接 · 线性时间 glob token 匹配（供 server/work/find.js 与 server/checkpoints.js 共用）
// 采用 DP 状态数组而非回溯正则，杜绝 **/、*、** 交替组合引发 ReDoS。
"use strict";

// token 支持：
// - "**"：匹配任意字符（含 /）
// - "**/"：匹配空串或任意以 / 结尾的前缀
// - "*"：匹配任意非 / 字符
// - "?"：匹配单个非 / 字符
// - Uint8Array(256)：单字节字符类掩码（含转义字面量）
// - 其他字符串：按单个字符精确匹配
/**
 * @param {Array<string | Uint8Array>} tokens
 * @param {string} value
 * @returns {boolean}
 */
function matchGlobTokens(tokens, value) {
  const m = tokens.length,
    n = value.length;
  // prev[j] 表示 tokens[0..i) 能否匹配 value[0..j)
  let prev = new Uint8Array(n + 1);
  prev[0] = 1;
  for (let i = 0; i < m; i++) {
    const tok = tokens[i],
      next = new Uint8Array(n + 1);
    if (tok === "**") {
      let seen = 0;
      for (let j = 0; j <= n; j++) {
        if (prev[j]) seen = 1;
        next[j] = seen;
      }
    } else if (tok === "**/") {
      // **/ 必须停在目录边界（/ 之后），或者匹配零个目录段
      let anyPrev = 0;
      for (let j = 0; j <= n; j++) {
        if (prev[j]) {
          next[j] = 1;
          anyPrev = 1;
        }
        if (anyPrev && j > 0 && value[j - 1] === "/") next[j] = 1;
      }
    } else if (tok === "*") {
      let run = 0;
      for (let j = 0; j <= n; j++) {
        if (prev[j]) run = 1;
        if (run) next[j] = 1;
        if (j < n && value[j] === "/") run = 0;
      }
    } else if (tok === "?") {
      for (let j = 0; j < n; j++) if (prev[j] && value[j] !== "/") next[j + 1] = 1;
    } else if (tok instanceof Uint8Array) {
      for (let j = 0; j < n; j++) {
        const code = value.charCodeAt(j);
        if (prev[j] && code < tok.length && tok[code] === 1) next[j + 1] = 1;
      }
    } else {
      for (let j = 0; j < n; j++) if (prev[j] && value[j] === tok) next[j + 1] = 1;
    }
    prev = next;
  }
  return prev[n] === 1;
}

module.exports = { matchGlobTokens };
