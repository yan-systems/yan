// Exercise picker and local-file drag via real Chromium and bridge, holding their text preparation across a root change.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, check, sleep, PAGE, TMP, HOME, WORK, BRIDGE_PORT } from "./lib.mjs";

const { send, evalJs, waitFor, close } = await connect();
const oldDraft = "Old root attachment draft",
  newDraft = "New root's unsent draft";
const seed = {
  version: 5,
  settings: {
    name: "OLD root",
    theme: "light",
    inkMotion: "off",
    activeProfileId: "p1",
    lastView: "chat",
    autoTitle: false,
    pendingWorkdir: WORK
  },
  profiles: [
    {
      id: "p1",
      source: "custom",
      name: "Fake",
      model: "fake",
      baseUrl: "http://127.0.0.1:" + (BRIDGE_PORT - 1) + "/v1",
      apiKey: "k",
      maxTokens: 8192,
      quota: "100k",
      usedTokens: 0
    }
  ],
  conversations: [],
  library: [],
  drafts: {}
};
const configAt = root => JSON.parse(readFileSync(root + "/配置.json", "utf8"));
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await evalJs(`localStorage.setItem("yan-chat-v1", ${JSON.stringify(JSON.stringify(seed))}); true`);
  await send("Page.navigate", { url: PAGE });
  await waitFor(`!!document.querySelector("#welcomeInput") && typeof document.querySelector("#openLibrary")?.onclick === "function"`);

  await evalJs(`(() => {
    const input = document.querySelector("#welcomeInput");
    input.value = ${JSON.stringify(oldDraft)};
    input.dispatchEvent(new Event("input"));
    return true;
  })()`);
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    try {
      if (configAt(HOME).drafts?.__new__?.text === oldDraft) break;
    } catch {}
  }
  check("old-root draft is already durable before attachment selection", configAt(HOME).drafts?.__new__?.text === oldDraft);

  // An independently initialized storage root, not a new directory asking to copy the old one.
  const alternate = TMP + "/alternate-attachment-root",
    altRoot = alternate + "/.yan";
  mkdirSync(altRoot + "/对话", { recursive: true });
  const altConfig = configAt(HOME);
  altConfig.settings.name = "NEW independent root";
  altConfig.settings.pendingWorkdir = "";
  altConfig.drafts = { __new__: { text: newDraft, attachments: [], quote: null, updatedAt: new Date().toISOString() } };
  writeFileSync(altRoot + "/配置.json", JSON.stringify(altConfig));

  mkdirSync(HOME + "/\u5377\u5b97", { recursive: true });
  const file = HOME + "/\u5377\u5b97" + "/old-local.txt";
  writeFileSync(file, "synthetic old root file contents");
  await evalJs(`(() => {
    const original = Blob.prototype.arrayBuffer;
    let release;
    const gate = new Promise(resolve => release = resolve);
    window.__attachmentGate = { calls: 0, writes: 0, release, original, fetch: window.fetch.bind(window) };
    Blob.prototype.arrayBuffer = async function (...args) {
      const value = await original.apply(this, args);
      if (this instanceof File && ["old-local.txt","old-picker.txt"].includes(this.name)) {
        window.__attachmentGate.calls++;
        await gate;
      }
      return value;
    };
    window.fetch = (...args) => {
      if (String(args[0]).includes("/api/files/put")) window.__attachmentGate.writes++;
      return window.__attachmentGate.fetch(...args);
    };
    const fileInput = document.querySelector("#fileInput");
    const dt = new DataTransfer();
    dt.items.add(new File(["synthetic picked bytes"], "old-picker.txt", {type: "text/plain"}));
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change"));

    return true;
  })()`);
  await evalJs(`(() => {
    const dt = new DataTransfer();
    const anchor = document.createElement("a");
    anchor.dataset.openFile = ${JSON.stringify(file.replaceAll("\\", "/"))};
    document.querySelector("#welcome").append(anchor);
    anchor.dispatchEvent(new DragEvent("dragstart", {bubbles:true, dataTransfer:dt}));
    document.querySelector("#welcome .composer").dispatchEvent(new DragEvent("drop", {bubbles:true, cancelable:true, dataTransfer:dt}));
    anchor.remove();
    return true;
  })()`);
  await waitFor(`window.__attachmentGate.calls === 2`, 15000);
  await evalJs(`document.querySelector("#openSettings").click(); document.querySelector('[data-tab="general"]').click(); true`);
  await evalJs(`(i => {
    i.value = ${JSON.stringify(alternate)};
    i.dispatchEvent(new Event("change"));
  })(document.querySelector("#settingStore")); true`);
  await waitFor(`__yanState().settings.name === "NEW independent root"`, 15000);
  check("an existing independent storage root is adopted during ingestion", await evalJs(`__yanState().conversations.length === 0`));
  await evalJs(`window.__attachmentGate.release(); true`);

  await sleep(1500);
  const after = await evalJs(`({
    writes: window.__attachmentGate.writes,
    draft: __yanState().drafts.__new__,
    value: document.querySelector("#welcomeInput").value
  })`);
  check("old scope cannot upload into adopted root", after.writes === 0, JSON.stringify(after));
  check(
    "adopted welcome draft receives no old attachments",
    after.draft?.attachments?.length === 0 && after.value === newDraft,
    JSON.stringify(after)
  );
  await evalJs(`(() => {
    const input = document.querySelector("#fileInput");
    const dt = new DataTransfer();
    dt.items.add(new File(["new root bytes"], "new.txt", { type: "text/plain" }));
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
    return true;
  })()`);
  await waitFor(`__yanState().drafts.__new__?.attachments?.some(a => a.name === "new.txt")`);
  check("new attachment selected after adoption remains usable", await evalJs(`__yanState().drafts.__new__.attachments.length === 1`));
  check("old draft is durable", configAt(HOME).drafts?.__new__?.text === oldDraft);
} finally {
  await evalJs(
    `if(window.__attachmentGate){window.__attachmentGate.release();Blob.prototype.arrayBuffer=window.__attachmentGate.original;window.fetch=window.__attachmentGate.fetch} true`
  ).catch(() => {});
  // The runner reuses its bridge across specs. Do not leave it pointing at the alternate fixture.
  if (await evalJs(`__yanState?.().settings.name === "NEW independent root"`).catch(() => false)) {
    await evalJs(`(() => {
      if (!document.querySelector("#settingStore")) {
        document.querySelector("#openSettings").click();
        document.querySelector('[data-tab="general"]').click();
      }
      const input = document.querySelector("#settingStore");
      input.value = ${JSON.stringify(TMP)};
      input.dispatchEvent(new Event("change"));
      return true;
    })()`);
    await waitFor(`__yanState().settings.name === "OLD root"`, 15000);
  }
  close();
}
