// 工作区的选区和正文共用一枚引签。验存下的出处与原文，不只看短签。
import { mkdirSync, writeFileSync } from "node:fs";
import { connect, check, PAGE, ARCHIVE } from "./lib.mjs";
const { send, evalJs, waitFor, close } = await connect();
const root = `${ARCHIVE}/摘引`;
mkdirSync(root, { recursive: true });
writeFileSync(`${root}/甲.md`, "# 甲文\n\n[借看](乙.txt)\n");
writeFileSync(`${root}/乙.txt`, "不要带上这行\r\n相同\r\n  原文\r\n相同\r\n");
const click = selector => evalJs(`document.querySelector(${JSON.stringify(selector)}).click();true`);
const tip = `document.querySelector('#quoteTip:not(.hidden) [data-tip=quote]')`;
const quote = `__yanState().drafts.__new__?.quote`;
async function pick(selector, start = 0, end) {
  await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`);
  await evalJs(`(() => {const el=document.querySelector(${JSON.stringify(selector)}), r=document.createRange(); r.selectNodeContents(el);
  if (el.firstChild?.nodeType===3) {r.setStart(el.firstChild,${start}); if (${end}!==undefined) r.setEnd(el.firstChild,${end});}
  const s=getSelection();s.removeAllRanges();s.addRange(r);return true;})()`);
  await waitFor(`!!${tip}`, 3000);
}
async function cite() {
  const { x, y } = await evalJs(`(() => {const r=${tip}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  await waitFor(`!${tip}`);
  return evalJs(`${quote}?.model`);
}
await send("Page.navigate", { url: PAGE });
await waitFor(`typeof document.querySelector('#openLibrary').onclick==='function'`);
await click("#stagePin");
await click("#stageWorkBtn");
await waitFor(`!!document.querySelector('[data-work-dir$="/摘引"]')`);
await click('[data-work-dir$="/摘引"]');
await waitFor(`!!document.querySelector('[data-work-file$="/甲.md"]')`);
await click('[data-work-file$="/甲.md"]');
await pick("#workContent .markdown h1");
check("预览里只有引用，不给文件建旁注", await evalJs(`document.querySelector('#quoteTip [data-tip=note]').classList.contains('hidden')`));
const md = await cite();
check(
  "从文档开始第一问，光标落到欢迎页",
  md === `工作区文件：${root}/甲.md\n甲文` && (await evalJs(`document.activeElement.id==='welcomeInput'`)),
  md
);
await click("#workContent .markdown a[data-file]");
await pick("#workContent .file-viewer-code", 7, 15);
const borrowed = await cite();
check("借看取实际文件、保留缩进，末尾换行不多算一行", borrowed === `工作区文件：${root}/乙.txt#L2-L3\n相同\n  原文\n`, borrowed);
await pick("#workContent .file-viewer-code", 15, 17);
await evalJs(`(() => {const dt=new DataTransfer();dt.setData('text/plain',getSelection().toString());
 const drag=(el,type)=>el.dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true}));
 drag(document.querySelector('#workContent pre'),'dragstart');drag(document.querySelector('#welcomeInput'),'drop');return true})()`);
check("同样的字拖到案上，认第四行", await evalJs(`${quote}.model.endsWith('/乙.txt#L4\\n相同')`), await evalJs(`${quote}.model`));
await click("[data-work-edit-borrowed]");
await waitFor(`!!document.querySelector('.work-file-editor')`);
await evalJs(`(()=>{const el=document.querySelector('.work-file-editor');el.focus();el.setSelectionRange(7,9);return true})()`);
await send("Input.insertText", { text: "没存" });
await evalJs(`document.querySelector('.work-file-editor').setSelectionRange(7,9); true`);
await waitFor(`!!${tip}`);
const draft = await cite();
check("编辑稿引用眼前文字并标未保存", draft === `工作区文件：${root}/乙.txt#L2 · 未保存\n没存`, draft);
// 真鼠标激活过页面，不能留着未存稿让下一例的离页撞上确认框。
await click("[data-work-save]");
await waitFor(`!document.querySelector('[data-work-save]')`);
await close();
