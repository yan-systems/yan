// 切签时焦点已交给页签按钮；切回后不再点编辑器，直接输入，核存回去的原文。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { check, connect, PAGE, WORK } from "./lib.mjs";

const root = `${WORK}/resume`,
  text = Array.from({ length: 240 }, (_, i) => `line ${i}: abcdefg\n`).join(""),
  grid = Array.from({ length: 100 }, (_, r) => Array.from({ length: 48 }, (_, c) => `r${r}c${c}`).join(",")).join("\n"),
  at = "2026-12-05T00:00:00.000Z";
mkdirSync(root, { recursive: true });
writeFileSync(`${root}/a.txt`, text);
writeFileSync(`${root}/b.csv`, grid);
const step = {
  id: "s",
  name: "write_file",
  status: "done",
  root,
  title: "a.txt",
  result: "已写入",
  arguments: "{}",
  change: { path: "a.txt", added: 240, removed: 0 },
  diff: { old: "", new: text }
};
const store = {
  version: 5,
  settings: {
    name: "测",
    theme: "light",
    inkMotion: "off",
    activeProfileId: "p",
    autoTitle: false,
    lastView: "chat",
    lastConversationId: "resume"
  },
  profiles: [{ id: "p", source: "custom", name: "测", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "fake" }],
  conversations: [
    {
      id: "resume",
      title: "切回编辑",
      createdAt: at,
      updatedAt: at,
      workdir: root,
      forks: [],
      threads: [],
      messages: [
        { id: "u", role: "user", content: "写一件。", timestamp: at },
        { id: "a", role: "assistant", content: "写好了。", status: "complete", work: true, timestamp: at, steps: [step] }
      ]
    }
  ],
  library: [],
  drafts: {}
};
const { send, evalJs, waitFor, close } = await connect();
const click = async selector => {
  const el = `document.querySelector(${JSON.stringify(selector)})`;
  await waitFor(`!!${el}`);
  await evalJs(`${el}.focus({preventScroll:true}); ${el}.click(); true`);
};
const tab = index => click(`#workTabs [data-work-tab="${index}"]`);
const save = async index => {
  const dot = `[data-work-save="${index}"]`;
  await click(dot);
  await waitFor(`!document.querySelector('${dot}')`);
};
const stage = `document.querySelector('#fileViewerStage')`,
  editor = `${stage}.querySelector('.work-file-editor')`;
const scroll = async top => {
  const actual = await evalJs(`${stage}.scrollTop = ${top}; ${stage}.scrollTop`);
  if (!actual) throw Error("样稿没有撑出滚距");
  return actual;
};
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await evalJs(`localStorage.setItem('yan-chat-v1', ${JSON.stringify(JSON.stringify(store))}); true`);
  await send("Page.navigate", { url: PAGE });
  await waitFor(`!document.querySelector('#chat').classList.contains('hidden')`);
  await click("#stagePin");
  await click("#stageWorkBtn");
  await click('[data-work-file$="/a.txt"]');
  await waitFor(`${stage}.textContent.includes('line 0:')`);
  const previewTop = await scroll(185);
  // 同一任务内把焦点交给对话框，必在异步取稿回来之前。
  await evalJs(
    `document.querySelector('[data-work-edit]').focus(); document.querySelector('[data-work-edit]').click(); document.querySelector('#chatInput').focus(); true`
  );
  await waitFor(`!!${editor}`);
  check("取稿回执不抢走后来点进的输入框", await evalJs(`document.activeElement === document.querySelector('#chatInput')`));
  const start = text.indexOf("abcdefg", text.indexOf("line 35:")),
    end = start + 4;
  await evalJs(`${editor}.focus(); ${editor}.setSelectionRange(${start}, ${end}, 'backward'); true`);
  const textTop = await scroll(613);
  await click("[data-work-edit]");
  await waitFor(`!!${stage}.querySelector('pre.file-viewer-code')`);
  check("退到预览仍在预览的原处", await evalJs(`${stage}.scrollTop === ${previewTop}`));
  await click("[data-work-edit]");
  await waitFor(`!!${editor}`);
  check(
    "再进编辑还原选区与原滚距",
    await evalJs(`${editor}.selectionStart === ${start} && ${editor}.selectionEnd === ${end} && ${stage}.scrollTop === ${textTop}`)
  );

  await click('[data-work-file$="/b.csv"]');
  await waitFor(`!!${stage}.querySelector('.file-viewer-table')`);
  await click("[data-work-edit]");
  const cell = `.work-table-cell[data-row="17"][data-col="4"]`;
  await waitFor(`!!document.querySelector('${cell}')`);
  await evalJs(`document.querySelector('${cell}').focus(); true`);
  const gridTop = await scroll(422),
    gridLeft = await evalJs(
      `${stage}.querySelector('.file-viewer-fit').scrollLeft = 88; ${stage}.querySelector('.file-viewer-fit').scrollLeft`
    );
  await click('[data-work-raw="true"]');
  await scroll(103);
  await click('[data-work-raw="false"]');
  check("表格与源码各记各的位置", await evalJs(`document.activeElement.matches('${cell}') && ${stage}.scrollTop === ${gridTop}`));
  await tab(0);
  check(
    "切签回来选区方向、焦点和滚距都在",
    await evalJs(
      `document.activeElement === ${editor} && ${editor}.selectionStart === ${start} && ${editor}.selectionEnd === ${end} && ${editor}.selectionDirection === 'backward' && ${stage}.scrollTop === ${textTop}`
    )
  );
  await send("Input.insertText", { text: "续" });
  await save(0);
  check("直接续写只换掉原选区", readFileSync(`${root}/a.txt`, "utf8") === text.slice(0, start) + "续" + text.slice(end));
  await tab(1);
  check(
    "回到原格且横纵滚距不变",
    gridLeft > 0 &&
      (await evalJs(
        `document.activeElement.matches('${cell}') && ${stage}.scrollTop === ${gridTop} && ${stage}.querySelector('.file-viewer-fit').scrollLeft === ${gridLeft}`
      ))
  );
  await send("Input.insertText", { text: "续" });
  await save(1);
  check("仍在原格末尾续写", readFileSync(`${root}/b.csv`, "utf8") === grid.replace("r17c4,", "r17c4续,"));
  await tab(0);
  check(
    "折叠选区还原为插入点",
    await evalJs(
      `document.activeElement === ${editor} && ${editor}.selectionStart === ${start + 1} && ${editor}.selectionEnd === ${start + 1}`
    )
  );
  const beforeDiff = await scroll(512);
  await click('[data-work-mode="changes"]');
  await waitFor(`!document.querySelector('#workStrips [data-work-file$="/b.csv"]')`);
  await click('#workStrips [data-work-file$="/a.txt"]');
  await waitFor(`!!${stage}.querySelector('.change-diff .split-diff')`);
  const diffTop = await scroll(965);
  await tab(0);
  check("同路径的文件与对照不串位置", await evalJs(`${stage}.scrollTop === ${beforeDiff}`));
  await tab(2);
  check("改动对照切回仍在原处", await evalJs(`!!${stage}.querySelector('.change-diff') && ${stage}.scrollTop === ${diffTop}`));
} finally {
  await close();
}
