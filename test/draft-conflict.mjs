// Two ordinary editors share one draft until a genuine divergent edit. Preserve both on conflict.
import { connect, check, sleep, PAGE, DEBUG, HOME, closePage } from "./lib.mjs";
import { readFileSync } from "node:fs";
const { send, evalJs, waitFor, close } = await connect();
const until = async (fn, timeout = 20000) => {
  for (const t = Date.now(); Date.now() - t < timeout; await sleep(120)) {
    try {
      if (await fn()) return;
    } catch {}
  }
  throw Error("timeout");
};
const readDrafts = () => JSON.parse(readFileSync(HOME + "/配置.json", "utf8")).drafts;
const c = {
  id: "two-editor",
  title: "Two editor conflict",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  profileId: "p1",
  messages: [{ id: "u", role: "user", content: "old question", timestamp: new Date().toISOString() }],
  forks: [],
  threads: []
};
await fetch(PAGE + "api/chats/save", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ root: "", savedAt: Date.now(), conversation: c })
});
const seed = {
  version: 5,
  settings: { name: "Test", theme: "light", inkMotion: "off", activeProfileId: "p1", autoTitle: false },
  profiles: [{ id: "p1", source: "custom", name: "Fake", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k" }],
  conversations: [],
  library: [],
  drafts: {}
};
await send("Page.navigate", { url: PAGE + "preview.html" });
await evalJs(`localStorage.setItem("yan-chat-v1", ${JSON.stringify(JSON.stringify(seed))}); true`);
await send("Page.navigate", { url: PAGE });
await waitFor(`!!document.querySelector('[data-conversation="two-editor"]')`, 8000);
await evalJs(`document.querySelector('[data-conversation="two-editor"] .history-open').click(); true`);
const put = text =>
  `(i=>{i.focus();i.value=${JSON.stringify(text)};i.dispatchEvent(new Event("input"));return document.activeElement===i;})(document.querySelector("#chatInput"))`;
const aFocused = await evalJs(put("A独立草稿"));
check("A inputs focused", aFocused);
await until(() => readDrafts()["two-editor"]?.text === "A独立草稿");
const target = await (await fetch(DEBUG + "/json/new?" + encodeURIComponent(PAGE), { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));
let seq = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result);
  }
};
const bs = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const be = async expression => {
  const r = await bs("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || "eval failed");
  return r.result.value;
};
try {
  await bs("Page.enable");
  await bs("Runtime.enable");
  await bs("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() =>
    be(
      `!window.__healthcheckLeaving && typeof document.querySelector("#openLibrary")?.onclick==="function" && !!document.querySelector('[data-conversation="two-editor"] .history-open')`
    )
  );
  await be(`document.querySelector('[data-conversation="two-editor"] .history-open').click(); true`);
  await until(() => be(`document.querySelector("#chatInput").value==="A独立草稿"`));
  check("non-conflicting edit is still shared with the second tab", await be(`Object.keys(__yanState().drafts).length===1`));
  await evalJs(`document.querySelector("#chatInput").focus(); true`);
  check("B inputs focused", await be(put("B完全不同的未发送草稿")));
  await until(() => readDrafts()["two-editor"]?.text === "B完全不同的未发送草稿");
  await send("Page.bringToFront");
  await evalJs(`document.dispatchEvent(new Event("visibilitychange")); true`);
  await waitFor(`__yanState().drafts["two-editor"]?.text==="B完全不同的未发送草稿"`, 20000);
  check(
    "A retains focused local text after remote B write",
    await evalJs(`document.querySelector("#chatInput").value==="A独立草稿"&&document.activeElement===document.querySelector("#chatInput")`)
  );
  let disk = JSON.parse(readFileSync(HOME + "/配置.json", "utf8"));
  check("B draft reached disk", disk.drafts["two-editor"].text === "B完全不同的未发送草稿");
  await evalJs(put("A独立草稿，继续添一句"));
  await until(() => Object.values(readDrafts()).some(d => d.text === "A独立草稿，继续添一句"));
  await bs("Page.bringToFront");
  await be(`document.dispatchEvent(new Event("visibilitychange")); true`);
  await until(() => be(`Object.values(__yanState().drafts).some(d=>d.text==="A独立草稿，继续添一句")`));
  check(
    "B still has its focused local text before reload",
    await be(`document.querySelector("#chatInput").value==="B完全不同的未发送草稿"`)
  );
  disk = JSON.parse(readFileSync(HOME + "/配置.json", "utf8"));
  const allTexts = Object.values(disk.drafts || {}).map(d => d.text);
  check(
    "both concurrent drafts remain durably recoverable",
    allTexts.includes("B完全不同的未发送草稿") && allTexts.includes("A独立草稿，继续添一句"),
    JSON.stringify(allTexts)
  );
  await be(`window.__healthcheckLeaving=true; true`);
  await bs("Page.reload");
  await until(() =>
    be(
      `!window.__healthcheckLeaving && typeof document.querySelector("#openLibrary")?.onclick==="function" && !!document.querySelector('[data-conversation="two-editor"] .history-open')`
    )
  );
  await be(`document.querySelector('[data-conversation="two-editor"] .history-open').click(); true`);
  await sleep(500);
  check(
    "B reload retains the shared draft",
    await be(`document.querySelector("#chatInput").value==="B完全不同的未发送草稿"`),
    await be(`document.querySelector("#chatInput").value`)
  );
  await send("Page.bringToFront");
  await send("Page.reload");
  await waitFor(`!!document.querySelector('[data-conversation="two-editor"] .history-open')`);
  await evalJs(`document.querySelector('[data-conversation="two-editor"] .history-open').click(); true`);
  check(
    "A reload retains its diverged private draft",
    await evalJs(`document.querySelector("#chatInput").value==="A独立草稿，继续添一句"`),
    await evalJs(`document.querySelector("#chatInput").value`)
  );
  // 同一基准上的两份编辑在保存请求途中并发：先让 B 写成，再发 A 的旧基准请求，
  // 经真实桥接 409 后的三方合并，两份仍在，不只是已同步那条前端路径。
  const nextConversation = { ...c, id: "cas-editor", title: "CAS editor conflict" };
  await fetch(PAGE + "api/chats/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ root: "", savedAt: Date.now(), conversation: nextConversation })
  });
  await send("Page.reload");
  await waitFor(`!!document.querySelector('[data-conversation="cas-editor"] .history-open')`);
  await evalJs(`document.querySelector('[data-conversation="cas-editor"] .history-open').click(); true`);
  await be(`window.__healthcheckLeaving = true; true`);
  await bs("Page.reload");
  await until(() =>
    be(
      `!window.__healthcheckLeaving && typeof document.querySelector("#openLibrary")?.onclick === "function" && !!document.querySelector('[data-conversation="cas-editor"] .history-open')`
    )
  );
  await be(`document.querySelector('[data-conversation="cas-editor"] .history-open').click(); true`);
  await evalJs(`(() => {
    const original=window.fetch.bind(window);
    let release;
    const gate=new Promise(resolve=>release=resolve);
    window.__draftCas={gated:0,conflicts:0,release,original};
    window.fetch=(...args)=>{
      if (String(args[0]).includes("/api/store/config/save") && String(args[1]?.body||"").includes("CAS A independent") && window.__draftCas.gated===0) {
        window.__draftCas.gated++;
        return gate.then(()=>original(...args)).then(response=>{if(response.status===409)window.__draftCas.conflicts++;return response;});
      }
      return original(...args);
    };
    true;
  })()`);
  await evalJs(put("CAS A independent"));
  await waitFor(`window.__draftCas.gated===1`);
  await bs("Page.bringToFront");
  await be(put("CAS B independent"));
  await until(() => be(`__yanState().drafts["cas-editor"]?.text === "CAS B independent"`));
  await until(async () => {
    const config = JSON.parse(readFileSync(HOME + "/配置.json", "utf8"));
    return config.drafts["cas-editor"]?.text === "CAS B independent";
  }).catch(async error => {
    // 盘上没有时把 B 页此刻的草稿一并报出，分清是输入没落进页里还是写盘没成
    throw Error(
      `${error.message}；B 页 ${await be(`JSON.stringify(__yanState().drafts["cas-editor"] || null)`)}，盘上 ${JSON.stringify(readDrafts())}`
    );
  });
  await evalJs(`window.__draftCas.release(); true`);
  await waitFor(`window.__draftCas.conflicts>0`);
  check("bridge rejected the stale A save with a real 409", await evalJs(`window.__draftCas.conflicts===1`));
  await until(async () => {
    const config = JSON.parse(readFileSync(HOME + "/配置.json", "utf8"));
    return Object.values(config.drafts).some(d => d.text === "CAS A independent");
  });
  const afterCas = JSON.parse(readFileSync(HOME + "/配置.json", "utf8")).drafts;
  const casTexts = Object.entries(afterCas)
    .filter(([key]) => key === "cas-editor" || key.endsWith(":cas-editor"))
    .map(([, d]) => d.text);
  check(
    "CAS conflict keeps remote shared draft and the independent local draft",
    afterCas["cas-editor"]?.text === "CAS B independent" && casTexts.includes("CAS A independent"),
    JSON.stringify(casTexts)
  );
  await evalJs(`window.fetch = window.__draftCas.original; true`);
} finally {
  await evalJs(`if(window.__draftCas){window.__draftCas.release();window.fetch=window.__draftCas.original} true`).catch(() => {});
  await closePage(target.id);
  ws.close();
  close();
}
