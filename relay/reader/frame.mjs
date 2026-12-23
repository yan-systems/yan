// 手机只收结构，不跑 Markdown，也不接受来包指定的标签、类名或属性。
const parts = new Map([
  ["messages", ["user", "assistant"]],
  ["user", ["user-bubble"]],
  ["user-bubble", ["ub-text"]],
  ["assistant", ["message-meta", "assistant-block"]],
  ["message-meta", ["meta-seal", "span"]],
  ["assistant-block", ["markdown", "thinking"]]
]);
const tags = new Set(
  "p br hr strong em del mark sup sub span h1 h2 h3 h4 h5 h6 blockquote ol ul li table thead tbody tr th td pre code".split(" ")
);
const code = new Set(["code-block", "code-head", "code-lang"]);
const body = kind => tags.has(kind) || code.has(kind);
const bytes = new TextEncoder();

function validate({ tree, width, theme, cut }) {
  if (!Number.isInteger(width) || width < 1 || width > 8192 || !["dark", "light"].includes(theme)) return false;
  if (!Array.isArray(tree) || tree[0] !== "messages") return false;
  if (cut !== undefined && (!["head", "block"].includes(cut) || (cut === "block") !== (tree.length === 1))) return false;
  let left = 8192;
  function visit(node, parent, depth) {
    if (--left < 0 || depth > 40) return false;
    const allowed = parts.get(parent);
    if (typeof node === "string") return !allowed;
    if (!Array.isArray(node)) return false;
    const kind = node[0];
    if (parent && !(allowed ? allowed.includes(kind) : (parent === "markdown" || body(parent)) && body(kind))) return false;
    if ((kind === "br" || kind === "hr") && node.length !== 1) return false;
    for (let i = 1; i < node.length; i++) if (!visit(node[i], kind, depth + 1)) return false;
    return true;
  }
  return visit(tree, null, 0);
}

// 以原始 JSON 串为基准（包括转义方式和 UTF-16 代理对中间的偏移）。先验整份，再允许改动 DOM。
export function applyFrame(previous, { t, base, n, start, remove, insert }) {
  const before = previous?.text ?? "";
  if (
    t !== "view" ||
    base !== (previous?.n ?? 0) ||
    n !== base + 1 ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(remove) ||
    remove < 0 ||
    start + remove > before.length ||
    typeof insert !== "string" ||
    before.length - remove + insert.length > 250000
  )
    throw Error("正文基帧不合");
  const text = before.slice(0, start) + insert + before.slice(start + remove);
  if (bytes.encode(JSON.stringify(text)).length > 250000) throw Error("正文超限");
  const view = JSON.parse(text);
  if (!view || !validate(view)) throw Error("正文结构无效");
  return { n, text, view };
}

// 所有结构部件按本地既定形制落下，长问句直接展全，不挂折叠与操作按钮。
export function element(doc, kind) {
  if (tags.has(kind)) return doc.createElement(kind);
  const message = kind === "user" || kind === "assistant";
  const inline = kind === "ub-text" || kind === "meta-seal" || kind === "code-lang";
  const el = doc.createElement(message ? "article" : inline ? "span" : "div");
  if (kind === "messages") el.id = "messages";
  else el.className = message ? "message " + kind : kind === "user-bubble" ? "user-bubble open" : kind;
  if (kind === "meta-seal") el.setAttribute("aria-hidden", "true");
  return el;
}
