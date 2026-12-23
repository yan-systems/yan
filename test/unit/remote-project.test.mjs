import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { project } from "../../server/remote/view.js";

const { remoteProjection } = load(["remoteProjection"]);

// 只模拟读 DOM 需要的接口。没有整树查询和 textContent；真实布局、样式与挂载另由浏览器验。
function el(selector, ...children) {
  const [tag, ...classes] = selector.split(".");
  let lastChild = null;
  for (const item of children) {
    const node = typeof item === "string" ? { nodeType: 3, data: item, length: item.length } : item;
    node.previousSibling = lastChild;
    lastChild = node;
  }
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: classes.join(" "),
    classList: { contains: name => classes.includes(name) },
    getAttribute(name) {
      return this[name] ?? null;
    },
    lastChild
  };
}
const messages = (...items) => Object.assign(el("div", ...items), { id: "messages" });
const user = (...content) => el("article.message.user", el("div.user-bubble.more", el("span.ub-text", ...content), el("button.ub-fold")));
const md = (...blocks) => el("div.markdown", ...blocks);
const assistant = (...parts) => el("article.message.assistant", el("div.assistant-block", ...parts));
const body = (...blocks) => messages(assistant(md(...blocks)));
const answer = (...blocks) => ["messages", ["assistant", ["assistant-block", ["markdown", ...blocks]]]];
const view = tree => ({ width: 860, theme: "light", tree });
const blank = { tree: ["messages"], cut: "block" };

function read(root) {
  const result = remoteProjection(root);
  // 用实际桥接校验整个输入（含文字节点、深度），限额同时验总线外包与内层请求。
  project(view(result.tree), true, result.cut);
  const request = JSON.stringify({
    root: "E:\\目录",
    conversation: "问".repeat(128),
    version: 1,
    session: "s".repeat(64),
    tail: true,
    view: view(result.tree),
    cut: result.cut
  });
  assert.ok(Buffer.byteLength(JSON.stringify({ path: "/api/remote/view", page: "页", id: "号", body: request })) < 900 * 1024);
  return result;
}

test("打开旁注不吞问答中的原字，也不投影注号", () => {
  const marked = [el("mark.note-anchor.active", "不"), el("sup.note-ref.active", "1")];
  assert.deepEqual(read(messages(user("请", ...marked, "要执行"))), read(messages(user("请不要执行"))));
  assert.deepEqual(read(body(el("p", "请", ...marked, "要执行"))), read(body(el("p", "请不要执行"))));
});

test("只从原页直属问答取正文，旁注只留被标的原字；印章虽不读屏仍可见", () => {
  const secret = () => md(el("p", "另处文字"));
  const meta = el(
    "div.message-meta",
    Object.assign(el("span.meta-seal.stamped", "言"), { "aria-hidden": "true" }),
    el("span", "模型 · 正午"),
    el("button.note-mark", "注 2")
  );
  const root = messages(
    el("div.context-divider", secret()),
    el("div", user("不取")),
    el("article.message.relay", "回报"),
    el("article.message.user", el("div.user-quote", "引文"), el("div.message-editor", el("span.ub-text", "改问"))),
    user("这", el("mark.note-anchor", "一句"), el("sup.note-ref", "1"), "？"),
    el(
      "article.message.assistant.is-new",
      meta,
      secret(),
      el(
        "div.assistant-block",
        el("details.reasoning", secret()),
        el("details.tool-stack", el("div.trail-note", secret())),
        el("div.trail-coda", secret()),
        el("div.tool-note", secret()),
        md(el("p", "正", el("mark.note-anchor", "文"), el("sup.note-ref", "2"))),
        el("div.message-error", "原始报错"),
        md(el("p", "收尾"))
      ),
      el("div.message-actions", secret())
    ),
    assistant(el("div.thinking", "正在凝神", secret()))
  );
  const expected = {
    tree: [
      "messages",
      ["user", ["user-bubble", ["ub-text", "这一句？"]]],
      [
        "assistant",
        ["message-meta", ["meta-seal", "言"], ["span", "模型 · 正午"]],
        ["assistant-block", ["markdown", ["p", "正文"]], ["markdown", ["p", "收尾"]]]
      ],
      ["assistant", ["assistant-block", ["thinking", "正在凝神"]]]
    ]
  };
  assert.deepEqual(read(root), expected);
  assert.deepEqual(read(root), expected);
  assert.deepEqual(read({ ...root, id: "sideMessages" }), { tree: ["messages"] });
});

test("前文收起仍有旧节点；隐藏层、链接去向、嵌件源码与图件一概不读", () => {
  const old = el("article.message.user.compacted", el("div.user-bubble", el("span.ub-text", "旧字")));
  const link = Object.assign(el("a", el("em", "题名")), { href: "https://example.invalid", "data-path": "本机路径" });
  const root = messages(
    old,
    Object.assign(user("不见"), { hidden: true }),
    assistant(
      md(
        el("div.html-app", el("pre.html-app-source", el("code", "源码"))),
        el("div.viz.viz-pending", el("div.code-head", el("span.code-lang", "占位"))),
        el("pre.hidden", "藏"),
        Object.assign(el("blockquote", "藏"), { style: { display: "none" } }),
        el("p", el("span.katex", "式"), el("span.math-pending", el("code", "式")), el("span.reply-shots", "图")),
        el(
          "p",
          link,
          el("button", "复制"),
          el("script", "脚本"),
          Object.assign(el("strong", "藏"), { "aria-hidden": "true" }),
          Object.assign(el("em", "藏"), { style: { visibility: "hidden" } }),
          el("span.ink-cursor", "光标"),
          el("sup", "上标")
        )
      )
    )
  );
  assert.deepEqual(read(root), { tree: answer(["p", ["span", ["em", "题名"]], ["sup", "上标"]]) });
  assert.deepEqual(read({ ...root, hidden: true }), { tree: ["messages"] });
});

test("流式外壳不占层级；保留表格空格位、嵌套列表和代码原文，略去排版缩进与空尾", () => {
  const table = el("table", "\n", el("thead", el("tr", el("th", "甲"), el("th", "乙"))), el("tbody", el("tr", el("td"), el("td", "值"))));
  const list = el("ol", "\n", el("li", "一", el("ul", el("li", el("strong", "二"), " ", el("code", "三")))), "\n");
  const code = el(
    "div.code-block",
    el("div.code-head", el("span.code-lang", "js"), el("button.code-copy", "复制")),
    el("pre", el("code.hljs.language-js", "  ", el("span.hljs-keyword", "let"), " x = 1;\n"))
  );
  const root = body(
    el("div.md-stable", el("h2", "题"), "\n", table, el("blockquote", "\n", list), code),
    el("div.md-tail", el("p", "新", el("span.ink-fresh", "字"), el("span.ink-cursor"), el("br"), "续"), "\n", el("p"))
  );
  assert.deepEqual(read(root), {
    tree: answer(
      ["h2", "题"],
      ["table", ["thead", ["tr", ["th", "甲"], ["th", "乙"]]], ["tbody", ["tr", ["td"], ["td", "值"]]]],
      ["blockquote", ["ol", ["li", "一", ["ul", ["li", ["strong", "二"], " ", ["code", "三"]]]]]],
      ["code-block", ["code-head", ["code-lang", "js"]], ["pre", ["code", "  let x = 1;\n"]]],
      ["p", "新字", ["br"], "续"]
    )
  });
});

test("高亮器的内嵌语言和渐显拆开的代理对也不丢字", () => {
  const script = el("span.language-javascript", el("span.hljs-keyword", "const"), " x = 1;");
  const code = el("code.hljs.language-xml", "<script>", script, "</script>");
  const fresh = el("p", "\ud83c", el("span.ink-fresh", "\udf0a"));
  assert.deepEqual(read(body(el("pre", code), fresh)), { tree: answer(["pre", ["code", "<script>const x = 1;</script>"]], ["p", "🌊"]) });
});

test("字节窗按完整块取连续后缀，不越过超大块；本地能放的仍交桥接二次缩窗", () => {
  const huge = "字".repeat(310000);
  const table = () => el("table", el("tbody", el("tr", el("td", huge), el("td", "短"))));
  const latest = () => el("p", "最新");
  const tail = el("div.md-tail", "\n", el("p"), el("p", el("em", " "), el("span.math-pending", "式")));
  assert.deepEqual(read(body(latest(), table(), tail)), blank);
  assert.deepEqual(read(messages(user("旧问"), assistant(md(latest(), table(), latest()), md(el("hr"))))), {
    tree: ["messages", ["assistant", ["assistant-block", ["markdown", ["p", "最新"]], ["markdown", ["hr"]]]]],
    cut: "head"
  });
  assert.deepEqual(read(messages(user("旧"), user("开头", el("mark.note-anchor", huge), "末尾"))), blank);
  assert.deepEqual(read(body(el("pre", el("code", '"\\\n'.repeat(160000))))), blank);
  const text = "🌊".repeat(78000);
  const local = read(body(el("p", text), latest()));
  assert.deepEqual(local, { tree: answer(["p", text], ["p", "最新"]) });
  assert.equal(project(view(local.tree), true).cut, "head");
  const escaped = read(body(el("p", "\0".repeat(100000)), el("p", text)));
  assert.deepEqual(escaped, { tree: answer(["p", text]), cut: "head" });
});

test("深度含文字、根为零；过深或过宽不能只给半份列表", () => {
  function nested(n) {
    let node = "字";
    while (n--) node = el("em", node);
    return node;
  }
  assert.equal(read(body(nested(36))).cut, undefined);
  assert.deepEqual(read(body(nested(37))), blank);
  assert.deepEqual(read(body(nested(5000), el("p", "近"))), { tree: answer(["p", "近"]), cut: "head" });
  const list = el("ul", ...Array.from({ length: 15000 }, () => el("li", "一")));
  assert.deepEqual(read(body(el("p", "旧"), list)), blank);
});

test("倒读到限即止，不枚举整段历史，不先展开巨型文本", () => {
  const trap = {
    get nodeType() {
      throw Error("不应读到早期节点");
    }
  };
  const root = body(trap, ...Array.from({ length: 16000 }, (_, i) => el("p", String(i))));
  const { tree, cut } = read(root);
  assert.equal(cut, "head");
  const blocks = tree[1][1][1].slice(1);
  assert.ok(blocks.length > 14000 && 4 + 2 * blocks.length <= 30000);
  assert.deepEqual(
    blocks,
    Array.from({ length: blocks.length }, (_, i) => ["p", String(16000 - blocks.length + i)])
  );
  const huge = {
    nodeType: 3,
    length: 100000000,
    get data() {
      throw Error("不应整串读入");
    }
  };
  assert.deepEqual(read(body(el("p", huge))), blank);
});
