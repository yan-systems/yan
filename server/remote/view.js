// 原页交来的是已画出的正文树，不是对话记录、Markdown 源文或 HTML。
// 每个节点只有固定种类和子节点，没有任意属性。字符串永远是文本（包括看起来像标签的代码）。
"use strict";
const TEXT = new Set([
  "p",
  "br",
  "hr",
  "strong",
  "em",
  "del",
  "mark",
  "sup",
  "sub",
  "span",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ol",
  "ul",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "code-block",
  "code-head",
  "code-lang",
  "pre",
  "code"
]);
const PARTS = new Map([
  ["messages", ["user", "assistant"]],
  ["user", ["user-bubble"]],
  ["user-bubble", ["ub-text"]],
  ["assistant", ["message-meta", "assistant-block"]],
  ["message-meta", ["meta-seal", "span"]],
  ["assistant-block", ["markdown", "thinking"]]
]);

function snapshot(view) {
  function invalid() {
    throw Error("正文结构无效");
  }
  if (!view || !Number.isInteger(view.width) || view.width < 1 || view.width > 8192 || !["light", "dark"].includes(view.theme)) invalid();
  let count = 0;
  function visit(node, parent, depth) {
    if (++count > 8192 || depth > 40) invalid();
    const parts = PARTS.get(parent);
    if (typeof node === "string" && parent && !parts && parent !== "br" && parent !== "hr") return;
    if (!Array.isArray(node) || typeof node[0] !== "string") invalid();
    const tag = node[0];
    if (
      parent === null ? tag !== "messages" : parts ? !parts.includes(tag) : !(parent === "markdown" || TEXT.has(parent)) || !TEXT.has(tag)
    )
      invalid();
    if ((tag === "br" || tag === "hr") && node.length !== 1) invalid();
    for (let i = 1; i < node.length; i++) visit(node[i], tag, depth + 1);
  }
  visit(view.tree, null, 0);
  // 只重新组装这三项；不透传页签、路径、对话号或其它本地字段。保证换线后的整帧也能装进一个包。
  const text = JSON.stringify({ width: view.width, theme: view.theme, tree: view.tree });
  if (Buffer.byteLength(JSON.stringify(text)) > 250000) throw Error("请缩小分享的正文范围");
  return text;
}

// 对序列化的树只替换一个连续区间。流式增长通常只是闭合标记之前插入几个字；
// 即使字不变，段落变成标题、表格重排、明暗切换也会有差分。偏移与 JS slice 一致。
function patch(n, base, before, after) {
  let start = 0,
    tail = 0;
  const common = Math.min(before.length, after.length);
  while (start < common && before[start] === after[start]) start++;
  while (tail < common - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { t: "view", n, base, start, remove: before.length - start - tail, insert: after.slice(start, after.length - tail) };
}

module.exports = { snapshot, patch };
