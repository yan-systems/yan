import { connect, check, sleep, PAGE, DEBUG, WORK } from "./lib.mjs";
const a = await connect();
let b;
let target;
try {
  await a.send("Page.navigate", { url: PAGE + "preview.html" });
  await a.evalJs(
    `localStorage.setItem("yan-chat-v1", JSON.stringify({ version: 4, settings: { name: "test", theme: "light", inkMotion: "off", mode: "work", pendingWorkdir: ${JSON.stringify(WORK)}, activeProfileId: "p1", autoTitle: false }, profiles: [{ id: "p1", source: "custom", name: "fake", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k", temperature: .7, maxTokens: 8192, quota: "", usedTokens: 0, systemPrompt: "" }], conversations: [], library: [], drafts: {} })); true`
  );
  await a.send("Page.navigate", { url: PAGE });
  await a.evalJs(
    `(i => { i.value = "帮我打个招呼"; i.dispatchEvent(new Event("input")); document.querySelector("#welcome .send-trigger").click(); })(document.querySelector("#welcomeInput")); true`
  );
  await a.waitFor(`!!document.querySelector("#approvalBar [data-approve]")`);
  await a.evalJs(
    `(i => { i.value = "PLAIN supplement"; i.dispatchEvent(new Event("input")); document.querySelector("#chatSend").click(); })(document.querySelector("#chatInput")); true`
  );
  const pending = `!!document.querySelector('#messages .tool-step-note[data-status="running"]')`;
  const visible = `!!document.querySelector('[data-note-now]')?.getClientRects().length`;
  await a.waitFor(pending);
  check(
    "owner has the immediate supplement action and approval controls",
    (await a.evalJs(visible)) && (await a.evalJs(`!!document.querySelector("#approvalBar [data-approve]")?.getClientRects().length`))
  );
  const id = await a.evalJs(`__yanState().conversations[0].id`);
  await sleep(1800);
  target = await (await fetch(DEBUG + "/json/new?about:blank", { method: "PUT" })).json();
  b = await connect(target.id);
  await b.send("Page.navigate", { url: PAGE });
  await b.waitFor(`!!document.querySelector('[data-conversation="${id}"]')`);
  await b.evalJs(`document.querySelector('[data-conversation="${id}"] .history-open').click(); true`);
  await b.waitFor(pending);
  await b.waitFor(`document.querySelector("#chatSend").title.includes("另一个页面")`);
  check("follower sees pending supplement without unusable immediate action", !(await b.evalJs(visible)));
  await b.waitFor(`!!document.querySelector('#messages [data-approve]')`);
  check(
    "follower sees pending command but cannot click the remote approval controls",
    await b.evalJs(`[...document.querySelectorAll('#messages [data-approve]')].every(b => !b.getClientRects().length)`)
  );
  check("owner still has its own action and pending note", (await a.evalJs(pending)) && (await a.evalJs(visible)));
  await a.evalJs(`document.querySelector("#chatSend").click(); true`);
  await b.waitFor(`!document.querySelector("#chatSend").title.includes("另一个页面")`, 20000);
  check("follower resumes ordinary composer controls after owner release", true);
} finally {
  if (b) await b.close();
  if (target) await fetch(DEBUG + "/json/close/" + target.id).catch(() => {});
  await a.close();
}
