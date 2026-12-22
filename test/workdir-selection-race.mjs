// A completed older directory validation must not overwrite a more recent binding/unbind.
import { mkdirSync, writeFileSync } from "node:fs";
import { connect, check, PAGE, WORK, BRIDGE_PORT, sleep } from "./lib.mjs";
const { send, evalJs, waitFor, close } = await connect();
const first = WORK + "/first",
  newer = WORK + "/newer";
mkdirSync(first, { recursive: true });
mkdirSync(newer, { recursive: true });
writeFileSync(first + "/first-marker.txt", "first\n");
writeFileSync(newer + "/newer-marker.txt", "newer\n");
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
    lastConversationId: "binding-race"
  },
  profiles: [
    { id: "p1", source: "custom", name: "fixture", model: "fake", baseUrl: "http://127.0.0.1:" + (BRIDGE_PORT - 1) + "/v1", apiKey: "fake" }
  ],
  conversations: [
    {
      id: "binding-race",
      title: "Binding race",
      createdAt: at,
      updatedAt: at,
      workdir: "",
      forks: [],
      threads: [],
      messages: [{ id: "u1", role: "user", content: "fixture", timestamp: at }]
    }
  ],
  library: [],
  drafts: {}
};
const workdir = "__yanState().conversations.find(c => c.id === 'binding-race')?.workdir || ''";
const openBinder = async () => {
  await evalJs('document.querySelector(\'[data-conversation="binding-race"] [data-history-action="menu"]\').click(); true');
  await waitFor("!!document.querySelector('.chip-pop [data-menu=\"bind\"]')");
  await evalJs("document.querySelector('.chip-pop [data-menu=\"bind\"]').click(); true");
  await waitFor("!!document.querySelector('#workdirCommit')");
};
const bind = async path => {
  await openBinder();
  await evalJs(
    "(i => {i.value = " +
      JSON.stringify(path) +
      "})(document.querySelector('#workdirInput')); document.querySelector('#workdirCommit').click(); true"
  );
};
const gate = async () =>
  evalJs(
    "(() => {const original = Response.prototype.json; let release; const promise = new Promise(r=>release=r); window.__bindGate={entered:false, exited:false, release:()=>{release(); Response.prototype.json=original;}}; Response.prototype.json=async function(...args){const value=await original.apply(this,args); if(value?.workdir?.replaceAll('\\\\','/').endsWith('/first')){window.__bindGate.entered=true; await promise; window.__bindGate.exited=true;} return value;}; return true})()"
  );
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await evalJs("localStorage.setItem('yan-chat-v1'," + JSON.stringify(JSON.stringify(settings)) + "); true");
  await send("Page.navigate", { url: PAGE });
  await waitFor("!document.querySelector('#chat').classList.contains('hidden')");
  await gate();
  await bind(first);
  await waitFor("window.__bindGate.entered");
  await bind(newer);
  await waitFor("(" + workdir + ").replaceAll('\\\\','/').endsWith('/newer')");
  await evalJs("window.__bindGate.release(); true");
  await waitFor("window.__bindGate.exited");
  await sleep(300);
  let current = await evalJs(workdir);
  check("last directory selection remains after first response returns", current.replaceAll("\\", "/").endsWith("/newer"), current);
  await gate();
  await bind(first);
  await waitFor("window.__bindGate.entered");
  await openBinder();
  await evalJs("document.querySelector('[data-unbind]').click(); true");
  await waitFor("!(" + workdir + ")");
  await evalJs("window.__bindGate.release(); true");
  await waitFor("window.__bindGate.exited");
  await sleep(300);
  current = await evalJs(workdir);
  check("unbind remains in effect after a stale binding response returns", !current, current);
} finally {
  await evalJs("window.__bindGate?.release(); true").catch(() => {});
  await close();
}
