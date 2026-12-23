import { element } from "./frame.mjs";

// 只有这些外壳会随末段窗口一起向前移动。没有消息 id，用完整子树匹配连续保留下来的块。
const windows = new Set(["messages", "assistant", "assistant-block", "markdown"]);
function make(doc, value) {
  if (typeof value === "string") return doc.createTextNode(value);
  const node = element(doc, value[0]);
  for (let i = 1; i < value.length; i++) node.append(make(doc, value[i]));
  return node;
}

function update(host, before, after, trimmed) {
  // 不对整树做编辑距离。只在可裁剪层按序找原封未动的子树；其间逐位改字，换种类才换节点。
  let at = 1,
    cursor = host.firstChild;
  let start = 1;
  function gap(end, until) {
    while (at < end || start < until) {
      const old = at < end ? before[at++] : undefined;
      if (start === until) {
        const gone = cursor;
        cursor = cursor.nextSibling;
        gone.remove();
        continue;
      }
      const value = after[start++];
      if (old === undefined) {
        host.insertBefore(make(host.ownerDocument, value), cursor);
        continue;
      }
      const node = cursor;
      cursor = node.nextSibling;
      if (typeof value === "string" && typeof old === "string") {
        if (value !== old) node.data = value;
      } else if (Array.isArray(value) && Array.isArray(old) && old[0] === value[0]) update(node, old, value, trimmed);
      else node.replaceWith(make(host.ownerDocument, value));
    }
  }
  const keys = new Map();
  if (windows.has(after[0])) {
    for (let i = before.length - 1; i >= 1; i--) {
      const key = JSON.stringify(before[i]);
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push(i);
    }
  }
  for (let j = 1; keys.size && j < after.length; j++) {
    const indices = keys.get(JSON.stringify(after[j]));
    if (!indices) continue;
    while (indices.length && indices.at(-1) < at) indices.pop();
    if (!indices.length) continue;
    gap(indices.pop(), j);
    start = j + 1;
    at++;
    cursor = cursor.nextSibling;
  }
  // 缩窗截到最后一答内部时，答、正文块都可能已变。仅剩一个外壳待配时从尾部对齐，
  // 再进它里面找仍在原位的段落，不能拿旧问替换新答。
  if (trimmed && after.length - start === 1 && before.length - at > 1) {
    const kind = after[start][0];
    if (windows.has(kind) && before.at(-1)[0] === kind) gap(before.length - 1, start);
  }
  gap(before.length, after.length);
}

// 找到横过视口上沿的那一段；往下读到的表格、代码仍由它原来的元素自行横滚。
function anchor(root, top) {
  let node = root;
  while (node === root || node.matches("article, .assistant-block, .markdown")) {
    const list = node.children;
    let lo = 0,
      hi = list.length;
    while (lo < hi) {
      const mid = (hi + lo) >>> 1;
      if (list[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
      else hi = mid;
    }
    if (!list[lo]) break;
    node = list[lo];
  }
  return { node, y: node.getBoundingClientRect().top };
}

// 专用正文滚动容器；布局、输入和入口留给外壳。不依赖原页的 JS、操作按钮或模型状态。
export function mountPaper(port) {
  const doc = port.ownerDocument;
  const root = element(doc, "messages");
  port.replaceChildren(root);
  port.classList.add("reader-scroll");
  let tree = ["messages"],
    follow = true;
  const near = () => port.scrollHeight - port.scrollTop - port.clientHeight <= 80;
  const scroll = () => {
    follow = near();
  };
  const resize = new ResizeObserver(() => {
    if (follow) port.scrollTop = port.scrollHeight;
  });
  resize.observe(port);
  resize.observe(root);
  port.addEventListener("scroll", scroll);
  return {
    draw({ tree: next, width, theme, cut }) {
      const pin = !follow && anchor(root, port.getBoundingClientRect().top + port.clientTop);
      if (doc.documentElement.dataset.theme !== theme) doc.documentElement.dataset.theme = theme;
      if (root.style.maxWidth !== width + "px") root.style.maxWidth = width + "px";
      update(root, tree, next, cut === "head");
      tree = next;
      if (!pin) port.scrollTop = port.scrollHeight;
      else if (root.contains(pin.node)) port.scrollTop += pin.node.getBoundingClientRect().top - pin.y;
      else port.scrollTop = 0; // 读到的段落已移出窗口，从仍保留的第一段接着读。
      follow = near();
    },
    close() {
      resize.disconnect();
      port.removeEventListener("scroll", scroll);
      tree = null;
      root.replaceChildren();
      root.remove();
      port.classList.remove("reader-scroll");
    }
  };
}
