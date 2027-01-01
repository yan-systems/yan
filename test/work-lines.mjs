// 执事正文指行：点的是整页预览，不是终端的选区，也不在工作区添页签。
import { mkdirSync, writeFileSync } from "node:fs";
import { ARCHIVE, PAGE, check, connect } from "./lib.mjs";

const root = `${ARCHIVE}/指行`,
  at = new Date().toISOString(),
  lines = Array.from({ length: 420 }, (_, i) => (i ? `第 ${i + 1} 行 <&>` : ""));
mkdirSync(`${root}/src`, { recursive: true });
writeFileSync(`${root}/src/main.js`, lines.join("\r\n"));
writeFileSync(`${root}/src/note#L2.md`, ["# 原件", "", "[下篇](child.txt)", ...lines.slice(3)].join("\n"));
writeFileSync(`${root}/src/child.txt`, "同层的下篇");
const content =
  "[单行](src/main.js#L328) · [整段](src/note%23L2.md#L328-L346) · [全文](src/note%23L2.md) · [网页](https://example.org/a.js#L328)";
const store = {
  version: 5,
  settings: {
    name: "测",
    theme: "light",
    inkMotion: "off",
    activeProfileId: "p1",
    autoTitle: false,
    lastView: "chat",
    lastConversationId: "lines"
  },
  profiles: [{ id: "p1", source: "custom", name: "假模型", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k" }],
  conversations: [
    {
      id: "lines",
      title: "指行",
      workdir: root,
      createdAt: at,
      updatedAt: at,
      forks: [],
      threads: [],
      messages: [
        { id: "u", role: "user", content: "指给我看。", timestamp: at },
        { id: "a", role: "assistant", content, timestamp: at, status: "complete" }
      ]
    }
  ],
  library: [],
  drafts: {}
};
const { send, evalJs, waitFor, close } = await connect();
await send("Page.navigate", { url: PAGE + "preview.html" });
await evalJs(`localStorage.setItem("yan-chat-v1", ${JSON.stringify(JSON.stringify(store))})`);
await send("Page.navigate", { url: PAGE });
await waitFor(`document.querySelectorAll('#messages .assistant a[data-file]').length === 3`);
check(
  "网页锚点仍是外链",
  await evalJs(`!!document.querySelector('#messages .assistant a[href="https://example.org/a.js#L328"]:not([data-file])')`)
);

// 不直接调处理函数，等画面上的链接能被鼠标点到。
async function click(path) {
  const link = `document.querySelector('#messages .assistant a[data-path="${path}"]')`,
    point = `(() => { const a = ${link}, r = a.getClientRects()[0], x = r.left + r.width / 2, y = r.top + r.height / 2;
      return a.contains(document.elementFromPoint(x, y)) && {x, y}; })()`;
  await waitFor(point);
  const { x, y } = await evalJs(point);
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
}
const marked = `CSS.highlights.get("yan-file-lines")`;
async function expectLines(end) {
  await waitFor(`!!${marked}`);
  const result = await evalJs(`(() => {
    const stage = document.querySelector('#fileViewerStage'), viewer = document.querySelector('#fileViewer'),
      range = [...${marked}][0], pos = range.getBoundingClientRect(), box = stage.getBoundingClientRect();
    return { text: range.toString(), visible: stage.scrollTop > 0 && pos.top >= box.top && pos.top < box.bottom,
      page: viewer.parentNode === document.body && !viewer.classList.contains('in-stage'),
      clean: getSelection().isCollapsed && document.querySelector('#quoteTip').classList.contains('hidden') };
  })()`);
  check(
    `整页预览滚到第 328 行，淡染至第 ${end} 行`,
    result.page && result.visible && result.text === lines.slice(327, end).join("\n"),
    JSON.stringify(result)
  );
  check("没有选区与引用浮签", result.clean);
}
async function dismiss() {
  await evalJs(`document.querySelector('#fileViewerClose').click()`);
  await waitFor(`document.querySelector('#fileViewer').classList.contains('hidden')`);
  check("关闭后无残留淡染", await evalJs(`!${marked}`));
}
await click("src/main.js#L328");
await expectLines(328);
await waitFor(`!${marked}`, 8000);
check("淡染自行消退，位置不变", await evalJs(`document.querySelector('#fileViewerStage').scrollTop > 0`));
await dismiss();

await evalJs(`document.querySelector('#stagePin').click(); document.querySelector('#stageWorkBtn').click()`);
await waitFor(`document.querySelector('#workCrumbs .here')?.title === ${JSON.stringify(root)}`);
// 两次探查尚未打开预览时同代。先点的先回，也不应把后点的那份挤掉。
await evalJs(`(() => {
  const native = window.fetch;
  window.holdHeads = [];
  window.fetch = async (input, init) => {
    if (init?.method !== 'HEAD' || !String(input).includes('/api/archive/file?') || !/main[.]js|note%23L2[.]md/.test(String(input))) return native(input, init);
    const response = await native(input, init);
    await new Promise(resolve => holdHeads.push(resolve));
    return response;
  };
  window.restoreHeads = () => { window.fetch = native; };
})()`);
await click("src/main.js#L328");
await waitFor(`holdHeads.length === 1`);
await click("src/note%23L2.md#L328-L346");
await waitFor(`holdHeads.length === 2`);
await evalJs(`restoreHeads(); holdHeads[0](); new Promise(resolve => requestAnimationFrame(() => resolve(true)))`);
check("已点下一条，前一条探查回包不再开窗", await evalJs(`document.querySelector('#fileViewer').classList.contains('hidden')`));
await evalJs(`holdHeads[1]()`);
await expectLines(346);
check("工作区开着也不新建页签", await evalJs(`!document.querySelector('#workTabs [data-work-tab]')`));
await dismiss();
await click("src/note%23L2.md");
await waitFor(`document.querySelector('#fileViewerStage h1')?.textContent === '原件'`);
check("字面 # 和普通链接不误定位", await evalJs(`document.querySelector('#fileViewerName').textContent === 'note#L2.md' && !${marked}`));
await evalJs(`document.querySelector('#fileViewerStage a[data-file="child.txt"]').click()`);
await waitFor(`document.querySelector('#fileViewerStage pre')?.textContent === '同层的下篇'`);
check("嵌套链接按文档所在层打开", await evalJs(`document.querySelector('#fileViewer').parentNode === document.body && !${marked}`));
await close();
