// A read that began before a rename must not install an editor for the renamed tab with the old write scope.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, check, PAGE, WORK, BRIDGE_PORT, sleep } from "./lib.mjs";

const { send, evalJs, waitFor, close } = await connect();
const root = WORK + "/editor-rename-race";
mkdirSync(root, { recursive: true });
writeFileSync(root + "/before.txt", "initial file\n");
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
    lastConversationId: "rename-race"
  },
  profiles: [
    { id: "p1", source: "custom", name: "fixture", model: "fake", baseUrl: "http://127.0.0.1:" + (BRIDGE_PORT - 1) + "/v1", apiKey: "fake" }
  ],
  conversations: [
    {
      id: "rename-race",
      title: "Rename race",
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
  await waitFor("!!document.querySelector('[data-work-file$=\"/before.txt\"]')");
  await evalJs("document.querySelector('[data-work-file$=\"/before.txt\"]').click(); true");
  await waitFor(
    "!!document.querySelector('[data-work-edit]') && document.querySelector('#fileViewerStage').textContent.includes('initial file')"
  );
  // Hold only the completed editor read. All filesystem operations still pass through the real bridge.
  await evalJs(`(() => {
    const real = Response.prototype.json;
    let release;
    const gate = new Promise(r => { release = r; });
    window.__releaseEditor = () => { release(); Response.prototype.json = real; };
    Response.prototype.json = async function(...args) {
      const result = await real.apply(this, args);
      if (result?.sig && result.text === "initial file\\n") {
        window.__editorReadReady = true;
        await gate;
        window.__editorReadReturned = true;
      }
      return result;
    };
    return true;
  })()`);
  await evalJs("document.querySelector('[data-work-edit]').click(); true");
  await waitFor("window.__editorReadReady === true");
  await evalJs(`(() => {
    const row = document.querySelector('[data-work-file$="/before.txt"]');
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: 40, clientY: 40 }));
    return true;
  })()`);
  await waitFor('!!document.querySelector(\'.chip-pop[data-kind="work-ctx"] [data-menu="rename"]\')');
  await evalJs('document.querySelector(\'.chip-pop[data-kind="work-ctx"] [data-menu="rename"]\').click(); true');
  await waitFor("document.activeElement?.classList.contains('work-rename')");
  await evalJs(`(() => {
    const input = document.activeElement;
    input.value = "after.txt";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    return true;
  })()`);
  await waitFor(
    "!!document.querySelector('[data-work-file$=\"/after.txt\"]') && document.querySelector('.work-tab.on')?.textContent.includes('after.txt')"
  );
  await waitFor("document.querySelector('#fileViewerStage')?.textContent.includes('initial file')");
  check("rename completed on disk before old editor response", existsSync(root + "/after.txt") && !existsSync(root + "/before.txt"));
  await evalJs("window.__releaseEditor(); true");
  await waitFor("window.__editorReadReturned === true");
  await sleep(150);
  const stale = await evalJs("!!document.querySelector('#fileViewerStage .work-file-editor')");
  check("old read does not install editor in renamed tab", !stale, stale ? "stale draft visible" : "preview remains");
  if (!stale) {
    await evalJs("document.querySelector('[data-work-edit]').click(); true");
    await waitFor("!!document.querySelector('#fileViewerStage .work-file-editor')");
  }
  await evalJs(`(() => {
    const input = document.querySelector("#fileViewerStage .work-file-editor");
    input.value = "edited after rename\\n";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    return true;
  })()`);
  await waitFor("!!document.querySelector('.work-tab.on [data-work-save]')");
  await evalJs("document.querySelector('.work-tab.on [data-work-save]').click(); true");
  await waitFor("!document.querySelector('.work-tab.on [data-work-save]')", 5000).catch(() => {});
  check(
    "editor saves to actual renamed file",
    readFileSync(root + "/after.txt", "utf8") === "edited after rename\n" && !existsSync(root + "/before.txt"),
    readFileSync(root + "/after.txt", "utf8")
  );
} finally {
  await evalJs("window.__releaseEditor?.(); true").catch(() => {});
  await close();
}
