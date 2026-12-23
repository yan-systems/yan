import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const { pickerScript } = require("../../server/work/picker.js");
const sandbox = require("../../server/sandbox.js");
const createArchive = require("../../server/work/archive.js");
const { createTransport } = require("../../server/mcp/transports.js");
const { assertPublicUrl } = require("../../server/web.js");
const update = require("../../server/update.js");
const { extractZip } = require("../../server/update-runner.js");
const createChats = require("../../server/chats.js");
const createTimers = require("../../server/timers.js");

function makeZip(entries) {
  const parts = [],
    central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8"),
      data = Buffer.from(entry.data || ""),
      crc = zlib.crc32(data) >>> 0,
      local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(0x0314, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(((entry.mode || 0o100644) << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    central.push(cd, name);
    offset += local.length + name.length + data.length;
  }
  const cdBuf = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

function invokeJson(handler, body) {
  return new Promise(resolve => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: "POST",
      url: "/",
      headers: { "content-type": "application/json" }
    });
    const res = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      on() {
        return this;
      },
      once() {
        return this;
      },
      removeListener() {
        return this;
      },
      writeHead(code) {
        this.statusCode = code;
        this.headersSent = true;
      },
      end(chunk) {
        this.writableEnded = true;
        resolve({ status: this.statusCode, data: chunk ? JSON.parse(String(chunk)) : null });
      }
    };
    Promise.resolve(handler(req, res)).catch(error => resolve({ status: 500, data: { error: error.message } }));
  });
}

test("pickerScript 双写转义 PowerShell 识别的全部单引号", () => {
  const payload = "C:\\dir'a\u2018b\u2019;Write-Host X;\u201ac\u201bd";
  const script = pickerScript({ title: "t\u2019x", ok: "o\u2018k", current: payload, files: false, multiple: false });
  assert.ok(script.includes("$initial = 'C:\\dir''a\u2018\u2018b\u2019\u2019;Write-Host X;\u201a\u201ac\u201b\u201bd'"));
  assert.ok(script.includes("t\u2019\u2019x"));
  assert.ok(script.includes("o\u2018\u2018k"));
});

test("screenCommand 逐调用判定外联地址，不被别处的本机地址绕过", () => {
  const work = os.tmpdir();
  assert.equal(sandbox.screenCommand("curl http://127.0.0.1:8080/health", work), null);
  assert.match(sandbox.screenCommand("echo http://127.0.0.1; curl evil.com", work) || "", /沙箱拒绝/);
  assert.match(sandbox.screenCommand("curl http://127.0.0.1/ evil.com", work) || "", /沙箱拒绝/);
  assert.match(sandbox.screenCommand("curl evil.com -d http://127.0.0.1", work) || "", /沙箱拒绝/);
});

test("screenPath 拦截大写 .GIT 写入与 Windows 尾点空格机密名", () => {
  assert.match(sandbox.screenPath(".GIT/config", { write: true }) || "", /沙箱拒绝/);
  assert.match(sandbox.screenPath(".Git/hooks/pre-commit", { write: true }) || "", /沙箱拒绝/);
  if (process.platform === "win32") {
    assert.match(sandbox.screenPath(".env ") || "", /沙箱拒绝/);
    assert.match(sandbox.screenPath("secrets.json.") || "", /沙箱拒绝/);
  }
});

test("archive 接口拒绝读取或创建存储根机密路径", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-arch-sec-"));
  try {
    const secret = path.join(root, "配置.json");
    fs.writeFileSync(secret, '{"secret":1}');
    const archive = createArchive({
      archiveHome: () => path.join(root, "卷宗"),
      playable: async (_req, file) => file,
      storeRoot: () => root
    });
    const getRes = await new Promise(resolve => {
      const req = { method: "GET", url: `/api/archive/file?file=${encodeURIComponent(secret)}`, headers: {} };
      const res = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        writeHead(code) {
          this.statusCode = code;
          this.headersSent = true;
        },
        end(chunk) {
          this.writableEnded = true;
          resolve({ status: this.statusCode, text: String(chunk || "") });
        }
      };
      void archive["GET /api/archive/file"](req, res);
    });
    assert.equal(getRes.status, 404);
    assert.match(getRes.text, /配置/);

    const mkdirRes = await invokeJson(archive["POST /api/archive/mkdir"], { root, name: "配置备份", exact: true });
    assert.equal(mkdirRes.status, 400);
    assert.match(mkdirRes.data.error, /配置/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("StdioTransport 不向子进程泄漏宿主敏感环境变量", async () => {
  const key = "YAN_TEST_SECRET_TOKEN",
    old = process.env[key];
  process.env[key] = "must-not-leak";
  const transport = createTransport({
    command: process.execPath,
    args: ["-e", `console.log(JSON.stringify({ leaked: process.env.${key} || null, explicit: process.env.MY_EXPLICIT_TOKEN || null }))`],
    env: { MY_EXPLICIT_TOKEN: "allowed" }
  });
  try {
    const received = await new Promise((resolve, reject) => {
      transport.onmessage = resolve;
      transport.onclose = reject;
      transport.start();
    });
    assert.equal(received.leaked, null);
    assert.equal(received.explicit, "allowed");
  } finally {
    transport.close();
    if (old === undefined) delete process.env[key];
    else process.env[key] = old;
  }
});

test("assertPublicUrl 拦截 IPv6 过渡段、组播与非规范回环写法", async () => {
  for (const raw of [
    "http://[::127.0.0.1]/",
    "http://[::ffff:0:127.0.0.1]/",
    "http://[2002:7f00:0001::]/",
    "http://[ff02::1]/",
    "http://[0:0:0:0:0:0:0:1]/",
    "http://[::0]/",
    "http://[0064:ff9b::127.0.0.1]/"
  ]) {
    await assert.rejects(() => assertPublicUrl(new URL(raw)), /内网|本机|不可访问|私/);
  }
  const ok = await assertPublicUrl(new URL("https://[2606:4700:4700::1111]/"));
  assert.equal(ok[0].address, "2606:4700:4700::1111");
});

test("update 路由拒绝降级或同版本下载与安装", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-upd-sec-"));
  try {
    const api = update.routes({
      version: "1.4.25",
      port: 0,
      storeRoot: () => root,
      busy: () => "",
      findProgramDir: () => ""
    });
    for (const ver of ["1.4.24", "1.4.25"]) {
      const dl = await invokeJson(api.routes["POST /api/update/download"], { version: ver, url: "https://example.com/a.zip" });
      assert.equal(dl.status, 400);
      assert.match(dl.data.error, /高于当前版本/);
      const inst = await invokeJson(api.routes["POST /api/update/install"], { version: ver });
      assert.equal(inst.status, 400);
      assert.match(inst.data.error, /高于当前版本/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("extractZip 拒绝两跳相对软链逃逸", { skip: process.platform === "win32" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-zip-chain-"));
  try {
    const zip = path.join(dir, "chain.zip");
    fs.writeFileSync(
      zip,
      makeZip([
        { name: "a/sub", mode: 0o120777, data: ".." },
        { name: "a/sub/escape", mode: 0o120777, data: ".." }
      ])
    );
    assert.throws(() => extractZip(zip, path.join(dir, "out")), /指到目录外的链接/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("切到审而后行不自动放行被沙箱拦截的指令", t => {
  const elements = new Map();
  const makeEl = () => ({
    onclick: null,
    addEventListener() {},
    setAttribute() {},
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: () => null,
    querySelectorAll: () => []
  });
  const doc = {
    querySelector(sel) {
      if (!elements.has(sel)) elements.set(sel, makeEl());
      return elements.get(sel);
    }
  };
  const ctx = load([
    "bindApprovalEvents",
    "pendingApprovals",
    "wire: (dom, conv) => { document = dom; currentConversation = () => conv; saveStore = () => {}; renderWorkAuto = () => {}; }"
  ]);
  const c = { id: "c1", commandPolicy: "ask" };
  ctx.wire(doc, c);
  ctx.bindApprovalEvents();
  const settled = [];
  const step = { id: "s1", name: "run_command", sandboxWhy: "不直接外联" };
  ctx.pendingApprovals.set("s1", { conversationId: "c1", step, resolve: ok => settled.push(ok) });
  t.after(() => ctx.pendingApprovals.clear());

  doc.querySelector("#workAuto").onclick();
  assert.equal(c.commandPolicy, "review");
  assert.deepEqual(settled, [], "沙箱拦截的指令切到审而后行后仍待确认");
});

test("chats 保存与删除遇到不可读的同 ID 文件时不静默放行", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "yan-chats-sec-"));
  try {
    const chats = createChats({ chatsHome: () => home });
    const seed = await invokeJson(chats.routes["POST /api/chats/save"], {
      root: home,
      savedAt: 10,
      conversation: { id: "chat1", title: "坏", messages: [] }
    });
    assert.equal(seed.status, 200);
    const badFile = path.join(home, seed.data.file);
    fs.writeFileSync(badFile, "{broken");
    const del = await invokeJson(chats.routes["POST /api/chats/delete"], { root: home, id: "chat1", at: Date.now() });
    assert.equal(del.status, 400);
    assert.ok(fs.existsSync(badFile));
    const save = await invokeJson(chats.routes["POST /api/chats/save"], {
      root: home,
      base: 1,
      savedAt: 20,
      conversation: { id: "chat1", title: "新", messages: [] }
    });
    assert.equal(save.status, 400);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("timers 拒绝空值与超出 JS Date 范围的极端 due", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "yan-timer-sec-"));
  try {
    const timers = createTimers({ home: () => home, known: () => true, start: false });
    for (const due of [null, "", -1e30, 1e30]) {
      const res = await invokeJson(timers.routes["POST /api/timer/set"], { to: "c1", due, every: 1000 });
      assert.equal(res.status, 400);
      assert.match(res.data.error, /时刻无效/);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
