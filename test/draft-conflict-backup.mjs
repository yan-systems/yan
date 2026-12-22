import { connect, check, sleep, PAGE, DEBUG, HOME } from "./lib.mjs";
import { readFileSync } from "node:fs";

const a = await connect();
const key = "conflict-backup-chat",
  owner = "backup-owner";
const privateKey = `tail:${owner}:${key}`,
  oldBackup = `tail:conflict-${owner}-old:${key}`,
  backup = `tail:conflict-${owner}-new:${key}`;
const T = "2026-01-01T00:00:00.000Z";
const draft = (text, updatedAt, extras = {}) => ({ text, updatedAt, attachments: [], quote: null, ...extras });
const config = {
  version: 5,
  settings: {
    name: "Test",
    theme: "light",
    inkMotion: "off",
    activeProfileId: "p",
    lastView: "chat",
    lastConversationId: key,
    autoTitle: false
  },
  profiles: [{ id: "p", source: "custom", name: "Fake", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k" }],
  memory: { items: [] },
  drafts: {
    [key]: draft("shared", T),
    [privateKey]: draft("owner private", T),
    [oldBackup]: draft("older backup", T),
    [backup]: draft("latest backup", "2026-01-02T00:00:00.000Z", { quote: { text: "saved quote", messageId: "u" } })
  }
};
const post = async (path, body) => {
  const r = await fetch(PAGE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw Error(`${path}: ${r.status} ${await r.text()}`);
};
const open = browser => browser.evalJs(`document.querySelector('[data-conversation="${key}"] .history-open').click(); true`);
const val = "(document.querySelector('#chatInput').value)";
const btn = "document.querySelector('#composerArea [data-take-old-tail]')";
const visible = `!${btn}.classList.contains("hidden")`;
const drafts = () => JSON.parse(readFileSync(HOME + "/配置.json", "utf8")).drafts;
const until = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) {
    try {
      if (await fn()) return;
    } catch {}
  }
  throw Error("fixture did not settle");
};
let b, target;
try {
  await a.send("Page.navigate", { url: PAGE + "preview.html" });
  await a.evalJs(`sessionStorage.setItem("yan-tab",${JSON.stringify(owner)}); true`);
  await post("api/chats/save", {
    root: "",
    savedAt: Date.now(),
    conversation: {
      id: key,
      title: "Conflict backup",
      createdAt: T,
      updatedAt: T,
      profileId: "p",
      messages: [{ id: "u", role: "user", content: "source", timestamp: T }],
      forks: [],
      threads: []
    }
  });
  await post("api/store/config/save", { savedAt: Date.now(), config });
  await a.send("Page.navigate", { url: PAGE });
  await a.waitFor(`!!document.querySelector('[data-conversation="${key}"] .history-open')`);
  await open(a);
  check("owner tab retains its live private draft", await a.evalJs(`${val}==="owner private" && !(${visible})`));

  target = await (await fetch(DEBUG + "/json/new?" + encodeURIComponent(PAGE), { method: "PUT" })).json();
  b = await connect(target.id);
  await b.send("Page.navigate", { url: PAGE });
  await b.waitFor(`!!document.querySelector('[data-conversation="${key}"] .history-open')`);
  await open(b);
  await sleep(1000);
  const adoption = await b.evalJs(
    `(() => { const d=__yanState().drafts; return {orphan:d[${JSON.stringify("tail:" + key)}]?.text, old:d[${JSON.stringify(oldBackup)}]?.text, latest:d[${JSON.stringify(backup)}]?.text, input:${val}, button:${btn}.textContent};})()`
  );
  check(
    "reload leaves both collision backups under their original keys, not an orphan",
    !adoption.orphan && adoption.old === "older backup" && adoption.latest === "latest backup" && adoption.input === "shared",
    JSON.stringify(adoption)
  );
  check(
    "backup is offered only as an explicit copy",
    adoption.button === "复制冲突备份" && (await b.evalJs(visible)),
    JSON.stringify(adoption)
  );
  await b.evalJs(`${btn}.click(); true`);
  const bTab = await b.evalJs('sessionStorage.getItem("yan-tab")'),
    bKey = `tail:${bTab}:${key}`;
  await until(() => drafts()[bKey]?.text === "latest backup");
  const after = drafts();
  check(
    "copy preserves both backup sources, owner tail, shared draft and quote on disk",
    after[backup]?.text === "latest backup" &&
      after[oldBackup]?.text === "older backup" &&
      after[privateKey]?.text === "owner private" &&
      after[key]?.text === "shared" &&
      after[bKey]?.quote?.text === "saved quote"
  );
  await b.send("Page.reload", {});
  await b.waitFor(`!!document.querySelector('[data-conversation="${key}"] .history-open')`);
  await open(b);
  check(
    "the copied draft and source survive a real reload",
    await b.evalJs(`${val}==="latest backup" && !(${visible}) && __yanState().drafts[${JSON.stringify(backup)}]?.text==="latest backup"`)
  );

  const newerKey = `tail:conflict-${owner}-later:${key}`;
  const current = JSON.parse(readFileSync(HOME + "/配置.json", "utf8"));
  delete current.言;
  delete current.savedAt;
  current.drafts[newerKey] = draft("concurrent newer backup", "2026-01-03T00:00:00.000Z");
  await post("api/store/config/save", { savedAt: Date.now(), config: current });
  await b.evalJs('document.dispatchEvent(new Event("visibilitychange")); true');
  await b.waitFor(`__yanState().drafts[${JSON.stringify(newerKey)}]?.text==="concurrent newer backup"`);
  check("a late backup cannot override the already copied private draft", await b.evalJs(`${val}==="latest backup" && !(${visible})`));
  check(
    "the owner tab remains untouched throughout",
    (await a.evalJs(`${val}==="owner private"`)) && drafts()[privateKey]?.text === "owner private"
  );
} finally {
  if (b) await b.close();
  if (target) await fetch(DEBUG + "/json/close/" + target.id).catch(() => {});
  await a.close();
}
