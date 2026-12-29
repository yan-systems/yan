// 2026-12-27 定期体检 PR 2 回归测试：后端有界解析、ReDoS、根作用域与低危收口
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);
const { createSseParser } = require("../../server/sse-parse.js");
const { htmlToText } = require("../../server/web.js");
const { parseBing } = require("../../server/search.js");
const { ignoreRule } = require("../../server/checkpoints.js");
const createStore = require("../../server/store.js");
const createFiles = require("../../server/files.js");
const createChats = require("../../server/chats.js");
const createBus = require("../../server/bus.js");
const createStage = require("../../server/stage.js");
const createArchive = require("../../server/work/archive.js");

function invokeRaw(handler, bodyText, { url = "/", method = "POST", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(Readable.from([Buffer.from(bodyText, "utf8")]), {
      method,
      url,
      headers: { "content-type": "application/json", ...headers }
    });
    const chunks = [];
    const res = {
      statusCode: 200,
      headersSent: false,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      writeHead(code, h = {}) {
        this.statusCode = code;
        this.headersSent = true;
        for (const [k, v] of Object.entries(h)) this.headers[k.toLowerCase()] = v;
      },
      write(chunk) {
        chunks.push(Buffer.from(chunk));
        return true;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        this.headersSent = true;
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: this.statusCode, text, json: () => JSON.parse(text) });
      }
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test("M5：createSseParser 分块推入大事件保持线性时间且不丢数据", () => {
  const events = [];
  const parser = createSseParser({
    limit: 4 * 1024 * 1024,
    onEvent: (event, data) => events.push({ event, data }),
    onError: message => {
      throw Error(message);
    }
  });
  parser.push("event: delta\ndata: ");
  const started = Date.now();
  const chunk = "a".repeat(1024);
  for (let i = 0; i < 600; i++) parser.push(chunk);
  parser.push("\n\n");
  assert.ok(Date.now() - started < 500, "分块推入耗时过长");
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "delta");
  assert.equal(events[0].data.length, 600 * 1024);
});

test("M6：htmlToText / parseBing / ignoreRule 在畸形输入下线性返回", () => {
  const badHtml = "<script>".repeat(5000) + "<!--".repeat(2000) + "<article>".repeat(1000) + "hello";
  const t1 = Date.now();
  htmlToText(badHtml);
  assert.ok(Date.now() - t1 < 500);
  const okText = htmlToText("<html><body><nav>menu</nav><main><p>正文</p><pre>  a &lt; b</pre></main></body></html>");
  assert.match(okText, /正文/);
  assert.match(okText, /a < b/);
  const bing = parseBing('<li class="b_algo"><h2><a href="https://example.com/a">Title</a></h2><p>Desc</p></li>', 5);
  assert.equal(bing.length, 1);
  assert.equal(bing[0].url, "https://example.com/a");
  const rule = ignoreRule("**/".repeat(40) + "target.txt", "");
  const t2 = Date.now();
  assert.equal(rule.test.test("a/".repeat(40) + "other.txt"), false);
  assert.equal(rule.test.test("a/b/target.txt"), true);
  assert.ok(Date.now() - t2 < 200);
});

test("Low #2：scopedRoute 收到 JSON null 不抛 TypeError", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-audit-store-"));
  try {
    const store = createStore({});
    const handler = store.scopedRoute(() => ({ ok: true }));
    const res = await invokeRaw(handler, "null");
    assert.equal(res.status, 200);
    assert.equal(res.json().ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Low #4：archive/stat 与 stage/open 拒绝探测或打开存储根机密文件", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-audit-guard-"));
  const archive = path.join(root, "卷宗");
  fs.mkdirSync(archive, { recursive: true });
  const secret = path.join(root, "配置.json");
  fs.writeFileSync(secret, "{}");
  try {
    const archiveRoutes = createArchive({ archiveHome: () => archive, storeRoot: () => root });
    const statRes = await invokeRaw(archiveRoutes["POST /api/archive/stat"], JSON.stringify({ path: secret }));
    assert.equal(statRes.status, 400);
    const stage = createStage({ root: () => root });
    const openRes = await invokeRaw(stage.routes["POST /api/stage/open"], JSON.stringify({ url: "file:///" + secret.replace(/\\/g, "/") }));
    assert.equal(openRes.status, 400);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Low #5：files 拒绝 Windows 保留设备名并检查锁内引用", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-audit-files-"));
  try {
    let refs = new Set();
    const files = createFiles({ filesHome: () => dir, referenced: () => refs });
    const putBad = await invokeRaw(files.routes["POST /api/files/put"], JSON.stringify({ id: "CON", kind: "text", name: "a.txt" }));
    assert.equal(putBad.status, 400);
    fs.writeFileSync(path.join(dir, "keep1.json"), JSON.stringify({ id: "keep1", kind: "text", file: "keep1.txt" }));
    fs.writeFileSync(path.join(dir, "keep1.txt"), "hi");
    refs = new Set(["keep1"]);
    const delRes = await invokeRaw(files.routes["POST /api/files/delete"], JSON.stringify({ id: "keep1" }));
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json().removed, 0);
    assert.deepEqual(delRes.json().kept, ["keep1"]);
    assert.equal(fs.existsSync(path.join(dir, "keep1.txt")), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Low #7：bus send/cancel 对非法 JSON 返回 400 而非抛 500", async () => {
  const bus = createBus({ dispatch: async () => {} });
  const r1 = await invokeRaw(bus.routes["POST /api/bus/send"], "{bad");
  assert.equal(r1.status, 400);
  const r2 = await invokeRaw(bus.routes["POST /api/bus/cancel"], "{bad");
  assert.equal(r2.status, 400);
});

test("Low #11：chats 拒绝 Windows 盘内相对路径", async () => {
  if (process.platform !== "win32") return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-audit-chats-"));
  try {
    const chats = createChats({ chatsHome: () => dir });
    const res = await invokeRaw(chats.routes["POST /api/chats/load"], JSON.stringify({ root: "\\relative" }));
    assert.equal(res.status, 500);
    assert.match(res.json().error, /绝对路径/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
