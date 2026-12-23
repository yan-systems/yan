import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const sandbox = require("../../server/sandbox.js");
const { nearestPassage } = require("../../server/work/text.js");
const { zipEntries } = require("../../server/update-runner.js");

test("screenStoreCommand 识别带空格存储根路径下的通配访问", () => {
  const root = process.platform === "win32" ? "C:\\Users\\John Doe\\.yan" : path.join(os.tmpdir(), "John Doe", ".yan");
  const cmd = `cat "${path.join(root, "*.json")}"`;
  assert.match(sandbox.screenStoreCommand(cmd, root, os.tmpdir()) || "", /拒绝/);
});

test("nearestPassage 对大量重复行不抛出异常且返回正常结果", () => {
  const source = Array.from({ length: 500 }, () => "dup").join("\n") + "\nalpha\nbeta\ngamma";
  const out = nearestPassage(source, "alpha\nbeta\ngamx");
  assert.match(out, /gamma/);
});

test("zipEntries 对越界的中央目录条目报损坏而非 RangeError", () => {
  const buf = Buffer.alloc(68);
  buf.writeUInt32LE(0x02014b50, 0);
  buf.writeUInt16LE(100, 28); // nameLength 超出 buffer 长度
  buf.writeUInt32LE(0x06054b50, 46);
  buf.writeUInt16LE(1, 56);
  buf.writeUInt32LE(46, 58);
  buf.writeUInt32LE(0, 62);
  assert.throws(() => zipEntries(buf), /ZIP 的目录损坏/);
});

test("maskedEgressArgs 脱敏 URL hash 中的敏感参数", () => {
  const { maskedEgressArgs } = load(["maskedEgressArgs"]);
  const out = maskedEgressArgs({ url: "https://example.com/cb#access_token=secret123&ok=1" }, "http_request");
  assert.doesNotMatch(out.url, /secret123/);
  assert.match(out.url, /ok=1/);
});

test("normalizeArguments 不为省略的可选参数写入 undefined 自有属性", () => {
  const { normalizeArguments } = load(["normalizeArguments"]);
  const res = normalizeArguments({ properties: { a: { type: "string" }, b: { type: "number" } }, required: ["a"] }, { a: "hi" });
  assert.equal(res.args.a, "hi");
  assert.equal(Object.hasOwn(res.args, "b"), false);
});

test("busReady 不泄漏未清理的等待者", async () => {
  const ctx = load(["busReady", "setup: () => { busSource = {}; busOpen = true; busTried = true; }"]);
  ctx.setup();
  const result = await ctx.busReady();
  assert.equal(result, true);
});
