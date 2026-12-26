import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const {
  withoutExtendedPrefix,
  stripTrailingWin,
  stripIllegalNameChars,
  hasIllegalNameChars,
  isReservedWinName
} = require("../../server/fs-names.js");
const { resolveStoreScope, storePathGuard, assertNotStorePath } = require("../../server/work/store-guard.js");
const createSkills = require("../../server/skills.js");
const createModel = require("../../server/model/index.js");
const { isLoopback } = require("../../server/web.js");

function makeStoreZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const local = Buffer.alloc(30 + nameBuf.length + dataBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    dataBuf.copy(local, 30 + nameBuf.length);
    locals.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((sum, buf) => sum + buf.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, ...centrals, eocd]));
}

test("fs-names helpers unify Windows normalization and reserved names", () => {
  assert.equal(withoutExtendedPrefix("\\\\?\\C:\\a\\b"), "C:\\a\\b");
  assert.equal(withoutExtendedPrefix("\\\\.\\UNC\\srv\\share\\dir"), "\\\\srv\\share\\dir");
  assert.equal(stripTrailingWin("/preview.html. ", { win: true }), "/preview.html");
  assert.equal(stripTrailingWin("C:\\a. \\.env .\\b..", { win: true, eachSegment: true }), "C:\\a\\.env\\b");
  assert.equal(stripTrailingWin("a.txt.", { win: false }), "a.txt.");
  assert.equal(stripIllegalNameChars("a:b*c?d"), "abcd");
  assert.equal(hasIllegalNameChars("ok.md"), false);
  assert.equal(hasIllegalNameChars("bad:name"), true);
  for (const name of ["CON", "prn.txt", "AUX.", "nul", "COM1", "COM¹", "com²", "LPT³", "lpt9.json"])
    assert.equal(isReservedWinName(name), true, `expected reserved: ${name}`);
  for (const name of ["console", "prn2", "com0", "lpt10", "notes.md"])
    assert.equal(isReservedWinName(name), false, `expected allowed: ${name}`);
});

test("skills rejects superscript Windows reserved names", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-skill-reserved-"));
  try {
    const skills = createSkills({ skillsHome: () => dir });
    let status = 0;
    let body = "";
    const res = {
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      writeHead(code) {
        status = code;
        this.headersSent = true;
      },
      end(chunk) {
        body = String(chunk || "");
        this.writableEnded = true;
      }
    };
    const stream = Readable.from([Buffer.from(JSON.stringify({ name: "COM¹", description: "test", body: "hi" }))]);
    await skills.routes["POST /api/skills/save"](stream, res);
    assert.equal(status, 400);
    assert.match(body, /保留名/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("store-guard checks raw and canonical paths symmetrically", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-store-guard-"));
  try {
    const scope = await resolveStoreScope(root);
    assert.match(String(storePathGuard(path.join(root, "配置.json"), scope)), /拒绝/);
    assert.match(String(storePathGuard(root, scope, { rootToo: true })), /拒绝/);
    assert.equal(storePathGuard(path.join(root, "工作", "a.txt"), scope), null);
    await assert.rejects(() => assertNotStorePath(path.join(root, "ChatGPT 登录.json"), root), /拒绝/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("model provider lookup rejects prototype keys", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yan-model-proto-"));
  try {
    const model = createModel({ home: () => root });
    let status = 0;
    let body = "";
    const req = Readable.from([
      Buffer.from(JSON.stringify({ profile: { api: "constructor", baseUrl: "http://127.0.0.1:1/v1", model: "x" } }))
    ]);
    const res = {
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      on() {},
      once() {},
      removeListener() {},
      writeHead(code) {
        status = code;
        this.headersSent = true;
      },
      end(chunk) {
        body = String(chunk || "");
        this.writableEnded = true;
      }
    };
    await model.routes["POST /api/test"](req, res);
    // 走 OpenAI 退路而不是把 Object 当作 provider 抛出 "provider.test is not a function"
    assert.ok(status >= 400);
    assert.doesNotMatch(body, /provider\..*is not a function|is not a function/);
    assert.equal(isLoopback("::ffff:127.0.0.1"), true);
    assert.equal(isLoopback("localhost."), true);
    assert.equal(isLoopback("[::1]"), true);
    assert.equal(isLoopback("example.com"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("openZipArchive shares total extraction budget across multiple reads", async () => {
  const app = load(["openZipArchive", "unzipSelected"]);
  const big = Buffer.alloc(6 * 1024 * 1024, 65);
  const bytes = makeStoreZip([
    { name: "a.xml", data: big },
    { name: "b.xml", data: big },
    { name: "c.xml", data: big }
  ]);
  const archive = app.openZipArchive(bytes);
  const first = await archive.read(name => name === "a.xml");
  assert.equal(first.get("a.xml").length, big.length);
  const second = await archive.read(name => name === "b.xml");
  assert.equal(second.get("b.xml").length, big.length);
  const third = await archive.read(name => name === "c.xml");
  assert.equal(third.has("c.xml"), false);
  assert.deepEqual(third.tooLarge, ["c.xml"]);
});

test("openZipArchive charges an entry read twice only once", async () => {
  const app = load(["openZipArchive"]);
  const big = Buffer.alloc(6 * 1024 * 1024, 66);
  const bytes = makeStoreZip([
    { name: "a.xml", data: big },
    { name: "b.xml", data: big },
    { name: "c.xml", data: big }
  ]);
  const archive = app.openZipArchive(bytes);
  const first = await archive.read(name => name === "a.xml");
  // 内联编辑先读快照、抽正文又读到同一份：第二遍不再扣预算（旧版此处会扣满 12 MB，b.xml 就取不出了）
  const again = await archive.read(name => name === "a.xml");
  assert.equal(again.get("a.xml"), first.get("a.xml"));
  const raw = await archive.read(name => name === "a.xml", { raw: true });
  assert.equal(raw.get("a.xml").length, big.length);
  const second = await archive.read(name => name === "b.xml");
  assert.equal(second.has("b.xml"), true);
  const third = await archive.read(name => name === "c.xml");
  assert.equal(third.has("c.xml"), false);
  assert.deepEqual(third.tooLarge, ["c.xml"]);
});
