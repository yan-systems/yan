// Actual bridge + synthetic same-name recreation before rename receipt.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, check, PAGE, WORK, BRIDGE_PORT, sleep } from "./lib.mjs";
const { send, evalJs, waitFor, close } = await connect();
const root = WORK + "/rename-reopen-race";
mkdirSync(root, { recursive: true });
writeFileSync(root + "/same.txt", "old file\n");
const at = "2026-12-05T00:00:00.000Z";
const settings = {
  version: 5,
  settings: {
    name: "fixture",
    theme: "light",
    inkMotion: "off",
    activeProfileId: "p1",
    autoTitle: false,
    lastView: "chat",
    lastConversationId: "rename-reopen"
  },
  profiles: [
    { id: "p1", source: "custom", name: "fixture", model: "fake", baseUrl: "http://127.0.0.1:" + (BRIDGE_PORT - 1) + "/v1", apiKey: "fake" }
  ],
  conversations: [
    {
      id: "rename-reopen",
      title: "Rename reopen",
      createdAt: at,
      updatedAt: at,
      workdir: root,
      forks: [],
      threads: [],
      messages: [{ id: "u1", role: "user", content: "fixture", timestamp: at }]
    }
  ],
  library: [],
  drafts: {}
};
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await evalJs("localStorage.setItem('yan-chat-v1'," + JSON.stringify(JSON.stringify(settings)) + "); true");
  await send("Page.navigate", { url: PAGE });
  await waitFor("!document.querySelector('#chat').classList.contains('hidden')");
  await evalJs("document.querySelector('#stagePin').click(); document.querySelector('#stageWorkBtn').click(); true");
  await waitFor("!!document.querySelector('[data-work-file$=\"/same.txt\"]')");
  await evalJs("document.querySelector('[data-work-file$=\"/same.txt\"]').click(); true");
  await waitFor(
    "!!document.querySelector('[data-work-edit]') && document.querySelector('#fileViewerStage').textContent.includes('old file')"
  );
  await evalJs(`(() => {
 const real=Response.prototype.json; let release; const gate=new Promise(r=>{release=r});
 window.__releaseRename=()=>{release();Response.prototype.json=real};
 Response.prototype.json=async function(...args){const result=await real.apply(this,args); if(result?.path==="moved.txt"){window.__renameDone=true;await gate;window.__renameReturned=true}return result};
 return true;
 })()`);
  await evalJs(
    `(() => {const row=document.querySelector('[data-work-file$="/same.txt"]');row.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2,buttons:2,clientX:40,clientY:40}));return true})()`
  );
  await waitFor('!!document.querySelector(\'.chip-pop[data-kind="work-ctx"] [data-menu="rename"]\')');
  await evalJs('document.querySelector(\'.chip-pop[data-kind="work-ctx"] [data-menu="rename"]\').click(); true');
  await waitFor("document.activeElement?.classList.contains('work-rename')");
  await evalJs(
    `(() => {const input=document.activeElement;input.value="moved.txt";input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",bubbles:true}));return true})()`
  );
  await waitFor("window.__renameDone===true");
  check(
    "rename committed on disk before delayed response",
    !existsSync(root + "/same.txt") && readFileSync(root + "/moved.txt", "utf8") === "old file\n"
  );
  writeFileSync(root + "/same.txt", "replacement file\n");
  await evalJs("document.querySelector('[data-work-refresh]').click(); true");
  await evalJs("document.querySelector('[data-work-file$=\"/same.txt\"]').click(); true");
  await waitFor("document.querySelector('#fileViewerStage')?.textContent.includes('replacement file')");
  // While the mutation's result is in flight, a new editor must wait; previewing unrelated files remains legal.
  await evalJs("document.querySelector('[data-work-edit]').click(); true");
  await sleep(300);
  check(
    "new editor cannot acquire a path with an unresolved rename",
    !(await evalJs("!!document.querySelector('#fileViewerStage .work-file-editor')"))
  );
  await evalJs("window.__releaseRename(); true");
  await waitFor("window.__renameReturned===true");
  await sleep(500);
  check(
    "reopened clean preview is still bound to replacement",
    await evalJs(
      "document.querySelector('.work-tab.on')?.textContent.includes('same.txt')&&document.querySelector('#fileViewerStage')?.textContent.includes('replacement file')"
    )
  );
  if (!(await evalJs("!!document.querySelector('#fileViewerStage .work-file-editor')")))
    await evalJs("document.querySelector('[data-work-edit]').click(); true");
  await waitFor("!!document.querySelector('#fileViewerStage .work-file-editor')");
  await evalJs(
    `(() => {const input=document.querySelector("#fileViewerStage .work-file-editor");input.value="new replacement draft\\n";input.dispatchEvent(new Event("input",{bubbles:true}));return true})()`
  );
  await waitFor("!!document.querySelector('.work-tab.on [data-work-save]')");
  const tab = await evalJs("document.querySelector('.work-tab.on')?.textContent");
  const draft = await evalJs("document.querySelector('#fileViewerStage .work-file-editor')?.value");
  check(
    "new replacement draft is still associated with same.txt after rename receipt",
    tab?.includes("same.txt") && draft === "new replacement draft\n",
    JSON.stringify({ tab, draft })
  );
  if (await evalJs("!!document.querySelector('.work-tab.on [data-work-save]')")) {
    await evalJs("document.querySelector('.work-tab.on [data-work-save]').click(); true");
    await sleep(500);
  }
  check(
    "new draft saves to replacement and leaves moved original intact",
    readFileSync(root + "/same.txt", "utf8") === "new replacement draft\n" && readFileSync(root + "/moved.txt", "utf8") === "old file\n",
    JSON.stringify({ replacement: readFileSync(root + "/same.txt", "utf8"), moved: readFileSync(root + "/moved.txt", "utf8") })
  );
} finally {
  await evalJs("window.__releaseRename?.(); true").catch(() => {});
  await close();
}
