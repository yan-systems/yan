// A fresh turn is preflighted asynchronously before it has a lease. Adopting a different
// existing storage root meanwhile must not post the old composer's snapshot into that root.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, check, sleep, PAGE, TMP, HOME, WORK } from "./lib.mjs";

const { send, evalJs, waitFor, close } = await connect();
let originalRoot;
const oldDraft = "PLAIN old root isolation test",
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
      baseUrl: "http://127.0.0.1:8798/v1",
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
const chatFiles = root =>
  existsSync(root + "/对话")
    ? readdirSync(root + "/对话").filter(name => name.endsWith(".json") && name !== "删除记录.json" && name !== "设置.json")
    : [];

try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await evalJs(`localStorage.setItem("yan-chat-v1", ${JSON.stringify(JSON.stringify(seed))}); true`);
  await send("Page.navigate", { url: PAGE });
  await waitFor(`!!document.querySelector("#welcomeInput") && typeof document.querySelector("#openLibrary")?.onclick === "function"`);

  originalRoot = await evalJs(`localStorage.getItem("yan-store-root")`);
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
  check("old-root draft is already durable before send", configAt(HOME).drafts?.__new__?.text === oldDraft);

  // An independently initialized storage root, not a new directory asking to copy the old one.
  const alternate = TMP + "/alternate-send-root",
    altRoot = alternate + "/.yan";
  mkdirSync(altRoot + "/对话", { recursive: true });
  const altConfig = configAt(HOME);
  altConfig.settings.name = "NEW independent root";
  altConfig.settings.pendingWorkdir = "";
  altConfig.drafts = { __new__: { text: newDraft, attachments: [], quote: null, updatedAt: new Date().toISOString() } };
  writeFileSync(altRoot + "/配置.json", JSON.stringify(altConfig));

  await evalJs(`(() => {
    const original = window.fetch.bind(window);
    let release;
    const gate = new Promise(resolve => release = resolve);
    window.__preflight = { calls: 0, chats: 0, release, original };
    window.fetch = (...args) => {
      if (String(args[0]).includes("/api/chat") && !String(args[0]).includes("/api/chats/")) window.__preflight.chats++;
      const prepare = String(args[0]).includes("/api/work/prepare") || String(args[1]?.body || "").includes('"path":"/api/work/prepare"');
      if (prepare && ++window.__preflight.calls === 1) return gate.then(() => original(...args));
      return original(...args);
    };
    document.querySelector("#welcomeInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    return true;
  })()`);
  await waitFor(`window.__preflight.calls === 1`);
  await evalJs(`document.querySelector("#openSettings").click(); document.querySelector('[data-tab="general"]').click(); true`);
  await evalJs(`(i => {
    i.value = ${JSON.stringify(alternate)};
    i.dispatchEvent(new Event("change"));
  })(document.querySelector("#settingStore")); true`);
  await waitFor(`__yanState().settings.name === "NEW independent root"`, 15000);
  check("an existing independent storage root is adopted during preflight", await evalJs(`__yanState().conversations.length === 0`));
  await evalJs(`window.__preflight.release(); true`);
  await waitFor(
    `[...document.querySelectorAll("[aria-busy]")].every(b => b.id !== 'welcomeSend' || b.getAttribute("aria-busy") !== "true")`
  );
  await sleep(3500);

  const after = await evalJs(`({
    chats: __yanState().conversations.length,
    requests: window.__preflight.chats,
    draft: __yanState().drafts.__new__?.text,
    value: document.querySelector("#welcomeInput").value
  })`);
  check(
    "old-root preflight starts no chat or model request in the new root",
    after.chats === 0 && after.requests === 0,
    JSON.stringify(after)
  );
  check("the new-root draft is untouched", after.draft === newDraft && after.value === newDraft, JSON.stringify(after));
  check("new-root disk has no leaked conversation", chatFiles(altRoot).length === 0, JSON.stringify(chatFiles(altRoot)));
  check("old-root draft remains recoverable on disk", configAt(HOME).drafts?.__new__?.text === oldDraft);
} finally {
  await evalJs(`if(window.__preflight){window.__preflight.release();window.fetch=window.__preflight.original} true`).catch(() => {});
  try {
    // The shard reuses one bridge/browser. Restore the actual bridge root, not just localStorage.
    if (originalRoot && (await evalJs(`localStorage.getItem("yan-store-root")`)) !== originalRoot) {
      await evalJs(`(() => {
        if (!document.querySelector("#settingStore")) {
          document.querySelector("#openSettings").click();
          document.querySelector('[data-tab="general"]').click();
        }
        const i = document.querySelector("#settingStore");
        i.value = ${JSON.stringify(TMP)};
        i.dispatchEvent(new Event("change"));
        return true;
      })()`);
      await waitFor(
        `localStorage.getItem("yan-store-root") === ${JSON.stringify(originalRoot)} && __yanState().settings.name === "OLD root"`,
        15000
      );
      check("the shard's original storage root is restored", true);
    }
  } finally {
    close();
  }
}
