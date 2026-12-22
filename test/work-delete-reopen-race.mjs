// A late removal result must not erase a new unsaved draft of a recreated file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, check, PAGE, WORK, BRIDGE_PORT, sleep } from "./lib.mjs";

const { send, evalJs, waitFor, close } = await connect();
const root = WORK + "/delete-reopen-race";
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
    lastConversationId: "delete-race"
  },
  profiles: [
    { id: "p1", source: "custom", name: "fixture", model: "fake", baseUrl: "http://127.0.0.1:" + (BRIDGE_PORT - 1) + "/v1", apiKey: "fake" }
  ],
  conversations: [
    {
      id: "delete-race",
      title: "Delete race",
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
    const real = Response.prototype.json;
    let release;
    const gate = new Promise(r => { release = r; });
    window.__releaseDelete = () => { release(); Response.prototype.json = real; };
    Response.prototype.json = async function(...args) {
      const result = await real.apply(this, args);
      if (result?.removed === "same.txt") {
        window.__deleteDone = true;
        await gate;
        window.__deleteReturned = true;
      }
      return result;
    };
    return true;
  })()`);
  await evalJs(`(() => {
    const row = document.querySelector('[data-work-file$="/same.txt"]');
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: 40, clientY: 40 }));
    return true;
  })()`);
  await waitFor('!!document.querySelector(\'.chip-pop[data-kind="work-ctx"] [data-menu="delete"]\')');
  await evalJs('document.querySelector(\'.chip-pop[data-kind="work-ctx"] [data-menu="delete"]\').click(); true');
  await waitFor("!document.querySelector('#confirmModal').classList.contains('hidden')");
  await evalJs("document.querySelector('#confirmOk').click(); true");
  await waitFor("window.__deleteDone === true");
  check("original file actually removed before delayed response", !existsSync(root + "/same.txt"));
  // External program recreates the same name after original deletion; user refreshes, opens and edits.
  writeFileSync(root + "/same.txt", "replacement file\n");
  await evalJs("document.querySelector('[data-work-refresh]').click(); true");
  await evalJs("document.querySelector('[data-work-file$=\"/same.txt\"]').click(); true");
  await waitFor("document.querySelector('#fileViewerStage')?.textContent.includes('replacement file')");
  await evalJs("document.querySelector('[data-work-edit]').click(); true");
  await waitFor("!!document.querySelector('#fileViewerStage .work-file-editor')");
  await evalJs(`(() => {
    const input = document.querySelector("#fileViewerStage .work-file-editor");
    input.value = "new draft survives\\n";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    return true;
  })()`);
  await waitFor("!!document.querySelector('.work-tab.on [data-work-save]')");
  await evalJs("window.__releaseDelete(); true");
  await waitFor("window.__deleteReturned === true");
  await sleep(300);
  const draft = await evalJs("document.querySelector('#fileViewerStage .work-file-editor')?.value");
  check("old delete receipt does not erase newly created draft", draft === "new draft survives\n", String(draft));
  if (draft === "new draft survives\n") {
    await evalJs("document.querySelector('.work-tab.on [data-work-save]').click(); true");
    await waitFor("!document.querySelector('.work-tab.on [data-work-save]')");
    check("replacement file can be saved", readFileSync(root + "/same.txt", "utf8") === "new draft survives\n");
  }
} finally {
  await evalJs("window.__releaseDelete?.(); true").catch(() => {});
  await close();
}
