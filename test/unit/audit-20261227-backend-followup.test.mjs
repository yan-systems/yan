// 2026-12-27 定期体检 Batch C（PR #721 后续加固）回归测试
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { matchGlobTokens } = require("../../server/glob.js");
const createCheckpoints = require("../../server/checkpoints.js");
const { ignoreRule } = createCheckpoints;
const createArchive = require("../../server/work/archive.js");
const createWork = require("../../server/work/index.js");
const createChats = require("../../server/chats.js");
const createStage = require("../../server/stage.js");
const { DOCPAGE_FILE, prepareBrowser } = createStage;
const createStore = require("../../server/store.js");
const createMcp = require("../../server/mcp/index.js");
const { McpClient } = require("../../server/mcp/client.js");
const { fileMime, receiveUpload } = require("../../server/http.js");
const { appleScript } = require("../../server/work/picker.js");
const { readOffice } = require("../../server/work/office.js");
const createEnv = require("../../server/env/index.js");

function invokeRaw(handler, bodyText, { url = "/", method = "POST", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(Readable.from([Buffer.from(bodyText, "utf8")]), {
      method,
      url,
      headers: { "content-type": "application/json", ...headers }
    });
    const chunks = [];
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      destroyed: false,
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
        this.writableEnded = true;
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: this.statusCode, text, json: () => JSON.parse(text) });
      }
    });
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test("glob 线性 DP 与 ignoreRule：无回溯 ReDoS、转义通配符、超长行跳过", () => {
  assert.equal(matchGlobTokens(["a", "**/", "b"], "a/x/y/b"), true);
  assert.equal(matchGlobTokens(["a", "*", "b"], "a/b"), false);
  const mask = new Uint8Array(256);
  mask["x".charCodeAt(0)] = 1;
  assert.equal(matchGlobTokens([mask, "y"], "xy"), true);
  assert.equal(matchGlobTokens([mask, "y"], "zy"), false);

  const nonConsec = ignoreRule("a/**/b/**/c/**/d", "");
  const t1 = Date.now();
  assert.equal(nonConsec.test.test("a/" + "x/b/".repeat(40) + "c/" + "x/".repeat(40) + "e"), false);
  assert.equal(nonConsec.test.test("a/1/b/2/c/3/d"), true);
  assert.ok(Date.now() - t1 < 200);

  const star = ignoreRule("a*a*a*a*b", "");
  const t2 = Date.now();
  assert.equal(star.test.test("a".repeat(2000)), false);
  assert.equal(star.test.test("a".repeat(20) + "b"), true);
  assert.ok(Date.now() - t2 < 200);

  const legacy = ignoreRule("**a**a**b", "", true);
  const t3 = Date.now();
  assert.equal(legacy.test.test("a".repeat(2000)), false);
  assert.equal(legacy.test.test("xxayyaazb"), true);
  assert.ok(Date.now() - t3 < 200);

  // 转义的 * 和 ? 只按字面匹配
  assert.equal(ignoreRule(String.raw`a\*b`, "").test.test("axb"), false);
  assert.equal(ignoreRule(String.raw`a\*b`, "").test.test("a*b"), true);
  assert.equal(ignoreRule(String.raw`a\?b`, "").test.test("axb"), false);
  assert.equal(ignoreRule(String.raw`a\?b`, "").test.test("a?b"), true);

  // 超长 .gitignore 行直接跳过
  assert.equal(ignoreRule("a".repeat(4097), ""), null);
});

test("checkpoints：Object.create(null) 索引防原型键冲突，rootOf 拒整盘与盘内相对路径，collect 容错", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "yan-cp-followup-"));
  const workDir = path.join(base, "work");
  const cpHome = path.join(base, "cp");
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, "toString"), "v1");
  fs.writeFileSync(path.join(workDir, "constructor"), "v2");
  fs.writeFileSync(path.join(workDir, "__proto__"), "v3");
  const cp = createCheckpoints({ home: () => cpHome });
  try {
    const took = await invokeRaw(
      cp.routes["POST /api/checkpoint/take"],
      JSON.stringify({ root: workDir, conversation: "c1", answer: "a1" })
    );
    assert.equal(took.status, 200, took.text);
    const again = await invokeRaw(
      cp.routes["POST /api/checkpoint/take"],
      JSON.stringify({ root: workDir, conversation: "c1", answer: "a2" })
    );
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json().read, 0, "第二次拍摄应命中 null 原型索引，不重读原型同名文件");

    const diskRoot = path.parse(workDir).root;
    const rootRejected = await invokeRaw(
      cp.routes["POST /api/checkpoint/take"],
      JSON.stringify({ root: diskRoot, conversation: "c1", answer: "a3" })
    );
    assert.equal(rootRejected.status, 400);
    if (process.platform === "win32") {
      for (const bad of ["\\foo", "C:foo"]) {
        const res = await invokeRaw(
          cp.routes["POST /api/checkpoint/take"],
          JSON.stringify({ root: bad, conversation: "c1", answer: "a4" })
        );
        assert.equal(res.status, 400, bad);
      }
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("archive：put/move 硬链接回退 COPYFILE_EXCL 不静默覆盖，move 删源失败回滚目标，file 返回 403 且守卫 headersSent", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-arch-followup-"));
  const archiveDir = path.join(root, "卷宗");
  fs.mkdirSync(archiveDir, { recursive: true });
  const secret = path.join(root, "配置.json");
  fs.writeFileSync(secret, "{}");
  const routes = createArchive({
    archiveHome: () => archiveDir,
    playable: async (_req, file) => file,
    storeRoot: () => root
  });
  try {
    // 1. put 在硬链接返回 EXDEV 时回退到 COPYFILE_EXCL，同名仍顺延不覆盖
    fs.writeFileSync(path.join(archiveDir, "note.txt"), "old");
    const origLink = fs.promises.link;
    fs.promises.link = async () => {
      throw Object.assign(Error("exdev"), { code: "EXDEV" });
    };
    try {
      const head = Buffer.from(JSON.stringify({ root: archiveDir, name: "note.txt" }));
      const putRes = await invokeRaw(routes["POST /api/archive/put"], Buffer.concat([head, Buffer.from("new")]), {
        url: `/api/archive/put?head=${head.length}`
      });
      assert.equal(putRes.status, 200, putRes.text);
      assert.equal(putRes.json().name, "note (2).txt");
      assert.equal(fs.readFileSync(path.join(archiveDir, "note.txt"), "utf8"), "old");
      assert.equal(fs.readFileSync(path.join(archiveDir, "note (2).txt"), "utf8"), "new");
    } finally {
      fs.promises.link = origLink;
    }

    // 2. move 删源失败时清掉新建立的目标链接，不留双份
    fs.writeFileSync(path.join(archiveDir, "src.txt"), "payload");
    const origUnlink = fs.promises.unlink;
    let failedOnce = false;
    fs.promises.unlink = async target => {
      if (!failedOnce && String(target).endsWith("src.txt")) {
        failedOnce = true;
        throw Object.assign(Error("busy"), { code: "EBUSY" });
      }
      return origUnlink(target);
    };
    try {
      const mv = await invokeRaw(routes["POST /api/archive/move"], JSON.stringify({ root: archiveDir, path: "src.txt", name: "dst.txt" }));
      assert.equal(mv.status, 400);
      assert.equal(fs.existsSync(path.join(archiveDir, "src.txt")), true);
      assert.equal(fs.existsSync(path.join(archiveDir, "dst.txt")), false);
    } finally {
      fs.promises.unlink = origUnlink;
    }

    // 3. /api/archive/file 拒绝存储根配置返回 403
    const fileRes = await invokeRaw(routes["GET /api/archive/file"], "", {
      method: "GET",
      url: `/api/archive/file?file=${encodeURIComponent(secret)}`
    });
    assert.equal(fileRes.status, 403);
    assert.match(fileRes.text, /配置/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("chats：墓碑查询使用 Object.hasOwn，不受原型键影响", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-chats-proto-"));
  try {
    const chats = createChats({ chatsHome: () => dir });
    assert.equal(chats.deleted("toString"), false);
    assert.equal(chats.deleted("constructor"), false);
    assert.equal(chats.exists("toString"), false);
    const trailRes = await invokeRaw(
      chats.routes["POST /api/chats/trail/put"],
      JSON.stringify({ root: dir, id: "toString", key: "k1", piece: { ok: 1 } })
    );
    assert.equal(trailRes.status, 200, trailRes.text);
    assert.equal(trailRes.json().skipped, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stage：raw 拒存储根配置备份下的 .md 返回 403，docpage 文件名唯一且匹配 DOCPAGE_FILE，prepareBrowser 原子写入", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-stage-followup-"));
  const backupDir = path.join(root, "配置备份");
  fs.mkdirSync(backupDir, { recursive: true });
  const secretDoc = path.join(backupDir, "snap.md");
  fs.writeFileSync(secretDoc, "secret");
  const stage = createStage({ root: () => root });
  try {
    const rawRes = await invokeRaw(stage.routes["GET /api/stage/raw"], "", {
      method: "GET",
      url: `/api/stage/raw?url=${encodeURIComponent(pathToFileURL(secretDoc).href)}`
    });
    assert.equal(rawRes.status, 403, rawRes.text);

    const body = '<div class="file-viewer-text"><p>hello</p></div>';
    const [p1, p2] = await Promise.all([
      invokeRaw(stage.routes["POST /api/stage/docpage"], JSON.stringify({ name: "a.md", body })),
      invokeRaw(stage.routes["POST /api/stage/docpage"], JSON.stringify({ name: "b.md", body }))
    ]);
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    assert.notEqual(p1.json().url, p2.json().url);
    assert.match(path.basename(p1.json().url), DOCPAGE_FILE);
    assert.match(path.basename(p2.json().url), DOCPAGE_FILE);

    const cfg = prepareBrowser({ command: "node", args: ["@playwright/mcp"] }, { root, bridgePort: 8787 });
    const outFile = cfg.args[cfg.args.indexOf("--config") + 1];
    assert.ok(fs.existsSync(outFile));
    assert.ok(JSON.parse(fs.readFileSync(outFile, "utf8")).network.blockedOrigins.includes("http://127.0.0.1:8787"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("work：missingHint 隐藏存储根机密文件，non-review screen 检查存储命令，dirHash 跳过存储文件", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-work-followup-"));
  const sub = path.join(root, "sub");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(root, "配置.json"), '{"secret":1}');
  fs.writeFileSync(path.join(root, "visible.txt"), "ok");
  fs.writeFileSync(path.join(sub, "a.txt"), "1");
  const work = createWork({ archiveHome: () => root, workHome: () => root, storeRoot: () => root, toolEnv: env => env });
  try {
    const readMiss = await invokeRaw(work.routes["POST /api/work/read"], JSON.stringify({ workdir: root, path: "nope.txt" }));
    assert.equal(readMiss.status, 400);
    assert.doesNotMatch(readMiss.json().error, /配置\.json/);
    assert.match(readMiss.json().error, /visible\.txt/);

    const screen = await invokeRaw(
      work.routes["POST /api/work/screen"],
      JSON.stringify({ workdir: root, command: `rm -rf "${path.join(root, "配置.json")}"` })
    );
    assert.equal(screen.status, 200);
    assert.ok(screen.json().why, "非 review 预检也应拦截针对存储根配置的操作");

    const p1 = await invokeRaw(work.routes["POST /api/work/prints"], JSON.stringify({ workdir: root, dirs: ["."] }));
    assert.equal(p1.status, 200);
    fs.writeFileSync(path.join(root, "配置.json"), '{"secret":2}');
    const p2 = await invokeRaw(work.routes["POST /api/work/prints"], JSON.stringify({ workdir: root, dirs: ["."] }));
    assert.equal(p2.status, 200);
    assert.equal(p1.json().dirs["."], p2.json().dirs["."], "dirHash 应跳过存储根保护文件");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("work/files：editHandler 在替换前原件变更时返回 stale: true；downloadTarget 拒绝保留设备名", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-files-followup-"));
  const file = path.join(root, "a.txt");
  fs.writeFileSync(file, "hello world\n");
  const work = createWork({ archiveHome: () => root, workHome: () => root, toolEnv: env => env });
  const realOpen = fs.promises.open;
  fs.promises.open = async (target, ...rest) => {
    if (String(target).endsWith(".tmp")) fs.writeFileSync(file, "external\n");
    return realOpen.call(fs.promises, target, ...rest);
  };
  try {
    const edited = await invokeRaw(
      work.routes["POST /api/work/edit"],
      JSON.stringify({ workdir: root, path: "a.txt", old: "hello", new: "HELLO" })
    );
    assert.equal(edited.status, 200, edited.text);
    assert.equal(edited.json().stale, true);
    assert.equal(fs.readFileSync(file, "utf8"), "external\n");
  } finally {
    fs.promises.open = realOpen;
  }

  const server = http.createServer((_req, res) => res.end("payload"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const dl = await invokeRaw(
      work.routes["POST /api/work/download"],
      JSON.stringify({ workdir: root, url: `http://127.0.0.1:${server.address().port}/CON` })
    );
    assert.equal(dl.status, 200, dl.text);
    assert.equal(dl.json().path, "下载文件");
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("http：fileMime 剥离 Windows 尾点/空格，receiveUpload 超限回 HTTP 413 而不掐断连接", async () => {
  assert.equal(fileMime("evil.HTML. "), process.platform === "win32" ? "text/plain; charset=utf-8" : "application/octet-stream");
  assert.equal(fileMime("evil.HTML"), "text/plain; charset=utf-8");
  assert.equal(fileMime("README"), "application/octet-stream");
  assert.equal(fileMime(".gitignore"), "application/octet-stream");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-http-413-"));
  const out = path.join(dir, "up.bin");
  const server = http.createServer(async (req, res) => {
    try {
      await receiveUpload(req, 4, () => out);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    } catch (error) {
      res.writeHead(error.status === 413 ? 413 : 400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const head = Buffer.from("{}");
    const response = await fetch(`http://127.0.0.1:${server.address().port}/upload?head=${head.length}`, {
      method: "POST",
      body: Buffer.concat([head, Buffer.from("0123456789")])
    });
    assert.equal(response.status, 413);
    assert.match((await response.json()).error, /过大/);
    assert.equal(fs.existsSync(out), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("store：目标校验失败时不调用 beforeMove", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "yan-store-order-"));
  const oldRoot = path.join(base, "old");
  const badNext = path.join(base, "bad", ".yan");
  const saved = process.env.YAN_HOME;
  process.env.YAN_HOME = oldRoot;
  fs.mkdirSync(oldRoot, { recursive: true });
  fs.mkdirSync(badNext, { recursive: true });
  fs.writeFileSync(path.join(badNext, "junk.txt"), "not empty");
  let movedCalled = 0;
  try {
    const store = createStore({
      beforeMove: () => {
        movedCalled += 1;
      }
    });
    const res = await invokeRaw(store.routes["POST /api/store/move"], JSON.stringify({ parent: path.join(base, "bad") }));
    assert.equal(res.status, 400);
    assert.equal(movedCalled, 0, "非空无配置目标应在 beforeMove 之前拒绝");
  } finally {
    if (saved === undefined) delete process.env.YAN_HOME;
    else process.env.YAN_HOME = saved;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("mcp：handleCall 保留合法 HTTP error.status 并归一化越界状态码", async () => {
  const origConnect = McpClient.prototype.connect;
  const origCall = McpClient.prototype.call;
  let throwErr = null;
  McpClient.prototype.connect = async function () {
    this.tools = [{ name: "ping" }];
    this.server = {};
    this.instructions = "";
    return this;
  };
  McpClient.prototype.call = async function () {
    throw throwErr;
  };
  const mcp = createMcp({ version: "t", toolEnv: env => env });
  try {
    const cfg = { command: "node" };
    await invokeRaw(mcp.routes["POST /api/mcp/list"], JSON.stringify({ servers: { s: cfg } }));
    throwErr = Object.assign(Error("bad gateway"), { status: 502 });
    const r502 = await invokeRaw(mcp.routes["POST /api/mcp/call"], JSON.stringify({ server: "s", config: cfg, tool: "ping" }));
    assert.equal(r502.status, 502);
    throwErr = Object.assign(Error("weird"), { status: 999 });
    const r400 = await invokeRaw(mcp.routes["POST /api/mcp/call"], JSON.stringify({ server: "s", config: cfg, tool: "ping" }));
    assert.equal(r400.status, 400);
  } finally {
    mcp.closeAll();
    McpClient.prototype.connect = origConnect;
    McpClient.prototype.call = origCall;
  }
});

test("picker / office / env：appleScript 转义、office 尾点扩展名、env handleClear 全平台判忙", async () => {
  const lines = appleScript({
    title: 'Pick "a"\\b\nc\rd\te\u0007',
    current: '/Users/me/dir"1',
    files: true,
    multiple: false
  });
  const joined = lines.join("\n");
  assert.ok(joined.includes('\\"a\\"\\\\b'));
  assert.ok(joined.includes("linefeed"));
  assert.ok(joined.includes("return"));
  assert.ok(joined.includes("tab"));
  assert.ok(joined.includes("(character id 7)"));
  assert.ok(!joined.includes("\\u0007"));

  assert.throws(() => readOffice("doc.docx. ", Buffer.alloc(10)), /文档压缩结构/);

  const env = createEnv({ envHome: () => "unused", route: h => h, inUse: () => true });
  await assert.rejects(env.routes["POST /api/env/clear"]({}), /本机工具进程仍在运行/);
});
