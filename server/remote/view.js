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

const MAX_BYTES = 250000,
  MAX_NODES = 8192;
const encoded = text => Buffer.byteLength(JSON.stringify(text));
// 插进帧里的 JSON 已是一层字符串，双引号和反斜杠还会再转义。扣除外层引号。
const cost = value => encoded(JSON.stringify(value)) - 2;
const containers = new Set(["messages", "assistant", "assistant-block", "markdown"]);

// 从末端收完整块。只允许在这些外壳的孩子之间断开，不切用户问句、表格、代码或段内样式。
// 遇到放不下的块就停，不能越过它再去捡前面的短句。
function suffix(tree, bytes, nodes) {
  let full = false;
  function count(node) {
    nodes--;
    if (Array.isArray(node)) for (let i = 1; i < node.length; i++) count(node[i]);
  }
  function take(node) {
    if (!Array.isArray(node) || !containers.has(node[0])) {
      count(node);
      bytes -= cost(node);
      if (nodes >= 0 && bytes >= 0) return node;
      full = true;
      return null;
    }
    const children = [];
    nodes--;
    bytes -= cost([node[0]]);
    if (nodes < 0 || bytes < 0) full = true;
    for (let i = node.length - 1; i >= 1 && !full; i--) {
      bytes--; // 逗号
      const child = take(node[i]);
      if (child !== null) children.push(child);
    }
    return full && !children.length ? null : [node[0], ...children.reverse()];
  }
  return take(tree);
}

// 按整档退窗，免得末尾每添一个字就挤掉开头，迫使中间的正文也跟着重传。
function allowance(total, limit, step) {
  const extra = Math.max(0, total - limit);
  return limit - (Math.ceil(extra / step) * step - extra);
}

function project(view, tail = false, sourceCut = undefined) {
  function invalid() {
    throw Error("正文结构无效");
  }
  if (!view || !Number.isInteger(view.width) || view.width < 1 || view.width > 8192 || !["light", "dark"].includes(view.theme)) invalid();
  let count = 0;
  function visit(node, parent, depth) {
    if (++count > (tail === true ? 32768 : MAX_NODES) || depth > 40) invalid();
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
  // 完整输入先验后裁。只重组白名单字段，绝不透传页签、路径或对话号。
  const { width, theme, tree } = view;
  // 原页在进入总线前也可能已经缩过窗。标记只能收紧范围，不能跳过结构校验或放开收信。
  if (sourceCut !== undefined) {
    if (tail !== true || !["head", "block"].includes(sourceCut) || (sourceCut === "block") !== (tree.length === 1)) invalid();
  }
  const text = JSON.stringify({ width, theme, tree, cut: sourceCut });
  const bytes = encoded(text);
  if (bytes <= MAX_BYTES && count <= MAX_NODES) return { text, cut: sourceCut };
  if (tail !== true) throw Error("请缩小分享的正文范围");
  const shell = encoded(JSON.stringify({ width, theme, tree: null, cut: "head" })) - 4; // 不计 null
  const kept =
    suffix(tree, allowance(bytes, MAX_BYTES, 50000) - shell, allowance(count, MAX_NODES, 1024)) ??
    suffix(tree, MAX_BYTES - shell, MAX_NODES); // 末块自己能放下就不为留白舍掉它
  const cut = kept ? "head" : "block";
  return { text: JSON.stringify({ width, theme, tree: kept ?? ["messages"], cut }), cut };
}

function snapshot(view, tail = false) {
  return project(view, tail).text;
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

module.exports = { snapshot, project, patch };
