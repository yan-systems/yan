// The real browser renders historical interruption differently from an actionable tail.
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { connect, check, sleep, PAGE, CHATS } from "./lib.mjs";

const { send, evalJs, waitFor, close } = await connect();
const diskConv = id => {
  const code = createHash("sha1").update(id).digest("hex").slice(0, 10),
    file = readdirSync(CHATS).find(name => name.endsWith(`·${code}.json`));
  if (!file) return null;
  try {
    return JSON.parse(readFileSync(`${CHATS}/${file}`, "utf8")).conversation;
  } catch {
    return null;
  }
};
const T = "2026-01-01T00:00:00.000Z";
const old = {
  id: "old",
  role: "assistant",
  status: "interrupted",
  timestamp: T,
  content: "Already written.",
  error: "页面刷新或连接中断，已写的部分都在",
  interruptedAt: T
};
const user = (id, content, relay) => ({ id, role: "user", timestamp: T, content, ...(relay ? { relay } : {}) });
const answer = (id, content) => ({ id, role: "assistant", timestamp: T, content, status: "complete" });
const next = { ...old, id: "current", error: "页面刷新或连接中断" };
const conversations = [
  {
    id: "historical",
    title: "Historical",
    createdAt: T,
    updatedAt: T,
    profileId: "p1",
    forks: [],
    threads: [],
    messages: [
      user("u", "Previous question"),
      old,
      user("r1", "Timer", [{ step: "s1", title: "timer", kind: "timer", ok: true }]),
      answer("a1", "Woke from timer"),
      user("r2", "Helper", [{ step: "s2", title: "helper", ok: true }]),
      answer("a2", "Helper completed")
    ]
  },
  {
    id: "current-chat",
    title: "Current",
    createdAt: T,
    updatedAt: T,
    profileId: "p1",
    forks: [],
    threads: [],
    messages: [user("u2", "RELAYHOLD"), next]
  }
];
const seed = `localStorage.setItem("yan-chat-v1", JSON.stringify(${JSON.stringify({ version: 5, settings: { name: "测", theme: "light", inkMotion: "off", activeProfileId: "p1", lastView: "chat", lastConversationId: "historical", autoTitle: false }, profiles: [{ id: "p1", source: "custom", name: "假模型", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k", maxTokens: 8192, quota: "100k", usedTokens: 0 }], conversations, library: [], drafts: {} })})); true`;
const state = id => `__yanState().conversations.find(c => c.id === "${id}")`;
const card = id => `document.querySelector('[data-message="${id}"]')`;
const details = id =>
  evalJs(
    `(a=>({ status:a.dataset.status, note:a.querySelector(".resume-note")?.textContent || "", historical:!!a.querySelector(".historical-interruption"), resume:!!a.querySelector('[data-action="resume"]'), retry:!!a.querySelector('[data-action="retry"]') }))(${card(id)})`
  );
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await sleep(500);
  await evalJs(seed);
  await send("Page.navigate", { url: PAGE });
  await waitFor(`!!${card("a2")}`);
  let got = await details("old");
  check(
    "old interrupted after timer and helper answers retains historical status only",
    got.status === "interrupted" && got.historical && !got.resume && got.retry && !got.note.includes("可由此续写"),
    JSON.stringify(got)
  );
  check(
    "later relay and answer rows stay visible",
    await evalJs(`!!${card("r1")} && !!${card("r2")} && !!${card("a1")} && !!${card("a2")}`)
  );
  await evalJs(`document.querySelector('[data-conversation="current-chat"] .history-open').click(); true`);
  await waitFor(`!!${card("current")}`);
  got = await details("current");
  check("last interrupted answer still actionable", got.resume && !got.historical && got.note.includes("可由此续写"), JSON.stringify(got));
  await sleep(500);
  await evalJs(
    `(i=>{i.value="新的真实问句";i.dispatchEvent(new Event("input"));document.querySelector("#chatSend").click();return true;})(document.querySelector("#chatInput"))`
  );
  await waitFor(`${state("current-chat")}.messages.length===4 && ${state("current-chat")}.messages.at(-1).status==="complete"`, 20000);
  got = await details("current");
  check(
    "same DOM message loses stale action when a new real turn is appended",
    got.status === "interrupted" && got.historical && !got.resume && got.retry,
    JSON.stringify(got)
  );
  check(
    "historical partial content and interruption metadata remain intact",
    await evalJs(`(m=>m.content==="Already written." && m.interruptedAt===${JSON.stringify(T)})(${state("current-chat")}.messages[1])`)
  );
  await evalJs(`__yanSave(); true`);
  let t = Date.now();
  while (
    Date.now() - t < 10000 &&
    !(diskConv("current-chat")?.messages?.length === 4 && diskConv("current-chat")?.messages?.at(-1)?.status === "complete")
  )
    await sleep(100);
  await send("Page.reload", {});
  await waitFor(`!!${card("current")}`);
  got = await details("current");
  check(
    "reload keeps historical interruption non-actionable",
    got.historical && !got.resume && got.status === "interrupted",
    JSON.stringify(got)
  );
} finally {
  await close();
}
