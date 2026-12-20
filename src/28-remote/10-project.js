// 言 · 同一扇窗：只读原页画出的正文。外层跟 07-paint 的部件走，内层只认正文的排版，不从消息或 HTML 补字。
const REMOTE_MARKDOWN = new Set(
  "p br hr strong em del mark sup sub span h1 h2 h3 h4 h5 h6 blockquote ol ul li table thead tbody tr th td pre code".split(" ")
);
const REMOTE_WINDOWS = new Set(["messages", "assistant", "assistant-block", "markdown"]);
const REMOTE_INDENT = new Set(["markdown", "blockquote", "ol", "ul", "table", "thead", "tbody", "tr"]);
const REMOTE_PARTS_ONLY = new Set([
  "messages",
  "user",
  "user-bubble",
  "assistant",
  "message-meta",
  "assistant-block",
  "code-block",
  "code-head"
]);

// 只认直属孩子。空串表示借用父层（不传这一层），其余未认出的连子树一起略去。
/** @param {string} parent @param {Element} el */
function remoteChild(parent, el) {
  const tag = el.tagName.toLowerCase(),
    cls = el.className,
    has = name => el.classList.contains(name);
  switch (parent) {
    case "messages":
      if (tag !== "article" || !has("message")) return;
      return has("user") ? "user" : has("assistant") ? "assistant" : undefined;
    case "user":
      if (tag === "div" && has("user-bubble")) return "user-bubble";
      return;
    case "user-bubble":
      if (tag === "span" && cls === "ub-text") return cls;
      return;
    case "assistant":
      if (tag === "div" && (cls === "message-meta" || cls === "assistant-block")) return cls;
      return;
    case "message-meta":
      if (tag === "span" && has("meta-seal")) return "meta-seal";
      if (tag === "span" && !cls) return "meta-text";
      return;
    case "assistant-block":
      if (tag === "div" && (cls === "markdown" || cls === "thinking")) return cls;
      return;
    case "meta-seal":
    case "meta-text":
    case "thinking":
      return;
    case "code-block":
      if (tag === "div" && cls === "code-head") return cls;
      if (tag === "pre" && !cls) return tag;
      return;
    case "code-head":
      if (tag === "span" && cls === "code-lang") return cls;
      return;
  }
  // 旁注的锚包着原字，紧跟的 sup.note-ref 才是注号。问句本来只有纯文本。
  if (tag === "mark" && cls === "note-anchor") return "";
  if (parent === "ub-text") return;
  if (tag === "span" && cls === "ink-fresh") return "";
  if (parent === "code-lang") return;
  if (parent === "markdown" && tag === "div" && (cls === "md-stable" || cls === "md-tail")) return "";
  if (tag === "div" && cls === "code-block") return cls;
  if (tag === "code" && has("hljs")) return tag;
  if (parent === "code" && tag === "span" && /^(?:hljs|language)-/.test(cls)) return "";
  // 没有兜底的“取里面的文字”：公式、画面、交互内容及其源码都不是普通行内排版。
  if (cls) return;
  if (tag === "a") return "span";
  if (REMOTE_MARKDOWN.has(tag)) return tag;
}

/** @param {HTMLElement} el */
function remoteHidden(el, seal = false) {
  // metadata 里的印是可见装饰，画它时特意标了不读屏。
  if (
    el.hidden ||
    el.classList.contains("hidden") ||
    el.classList.contains("compacted") ||
    (!seal && el.getAttribute("aria-hidden") === "true")
  )
    return true;
  const css = el.ownerDocument?.defaultView?.getComputedStyle(el) ?? el.style;
  return css?.display === "none" || css?.visibility === "hidden" || css?.visibility === "collapse" || css?.contentVisibility === "hidden";
}

/**
 * 从末尾倒读。只有四层外壳允许带着已收妥的孩子返回；其余任一层撞限，整块作废，不再往前找。
 * @param {HTMLElement} messages
 * @returns {{tree: any[], cut?: "head" | "block"}}
 */
function remoteProjection(messages) {
  if (messages?.id !== "messages") return { tree: ["messages"] };
  for (let el = messages; el; el = el.parentElement) if (remoteHidden(el)) return { tree: ["messages"] };
  // 连总线外包的转义也算上，给会话、根、版本等留 8 KiB。下行的第二次缩窗仍归桥接。
  const encoder = new TextEncoder();
  let bytes = (900 - 8) * 1024,
    nodes = 30000,
    full = false;
  // 被剥掉的包裹和空内容也不能无限扫；单条巨型文本先问长度，绝不先取整棵树的 textContent。
  let visits = 120000,
    units = 2 * 1024 * 1024;
  function spend(size, depth) {
    bytes -= size;
    if (--nodes < 0 || bytes < 0 || depth > 40) full = true;
    return !full;
  }
  // 强调、链接等包着的空白不算一段；只在段落收口时判，不能删掉句中的空格。
  function blank(item) {
    if (typeof item === "string") return !/\S/.test(item);
    return item.length > 1 && item.every((child, i) => i === 0 || blank(child));
  }
  function read(host, kind, depth) {
    const tag = kind === "meta-text" ? "span" : kind,
      windowed = REMOTE_WINDOWS.has(kind),
      before = bytes,
      count = nodes;
    // [\"种类\"] 加分隔逗号，根也多算一个逗号。种类全是固定 ASCII。
    if (!spend(tag.length + 7, depth)) return null;
    const out = [],
      pieces = [];
    let length = 0;
    // 渐显、语法高亮与旁注可能把一句话分成许多截，包括拆在代理对中间。合拢一次再计费。
    function flush() {
      if (!length || full) return;
      const text = pieces.reverse().join("");
      pieces.length = length = 0;
      const quoted = JSON.stringify(text);
      if (quoted.length > bytes) full = true;
      else if (spend(encoder.encode(JSON.stringify(quoted)).length - 2 + 1, depth + 1)) out.push(text);
    }
    function collect(parent, wrappers) {
      for (let node = parent.lastChild; node && !full; node = node.previousSibling) {
        if (--visits < 0) {
          full = true;
          break;
        }
        if (node.nodeType === 3) {
          if (REMOTE_PARTS_ONLY.has(kind) || !node.length) continue;
          if ((units -= node.length) < 0 || node.length > bytes - length) {
            full = true;
            break;
          }
          const text = node.data;
          if (REMOTE_INDENT.has(kind) && !/\S/.test(text)) continue;
          pieces.push(text);
          length += text.length;
          if (windowed) flush();
          continue;
        }
        if (node.nodeType !== 1) continue;
        const child = remoteChild(kind, node);
        if (child === undefined || remoteHidden(node, child === "meta-seal")) continue;
        if (child === "") {
          if (wrappers >= 40) full = true;
          else collect(node, wrappers + 1);
          continue;
        }
        flush();
        if (full) break;
        const item = read(node, child, depth + 1);
        if (item) out.push(item);
      }
    }
    if (kind !== "br" && kind !== "hr") collect(host, 0);
    flush();
    if (full && !windowed) return null;
    // 空尾不能冒充最新一块；表格中的空格位则不可错列。
    if ((!out.length && !["br", "hr", "td", "th", "li"].includes(kind)) || (kind === "p" && out.every(blank))) {
      bytes = before;
      nodes = count;
      return null;
    }
    out.push(tag);
    return out.reverse();
  }
  const tree = read(messages, "messages", 0) ?? ["messages"];
  return full ? { tree, cut: tree.length === 1 ? "block" : "head" } : { tree };
}
