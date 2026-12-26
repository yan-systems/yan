import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { atomicTempPath, replaceFileSync, replaceFileAsync } = require("../../server/atomic.js");
const { createSseParser } = require("../../server/sse-parse.js");
const { translateSse } = require("../../server/model/sse.js");
const { readLimitedJson } = require("../../server/web.js");
const { scanCommand, outsideWorkWriteWhy, screenStoreCommand } = require("../../server/sandbox.js");

test("server/atomic.js sanitizes temp names and honors verify guard", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-atomic-shared-"));
  try {
    const temp = atomicTempPath(path.join(dir, `${"a".repeat(200)}:ads.txt`), "tag");
    const base = path.basename(temp);
    assert.ok(!base.includes(":"));
    assert.ok(base.startsWith(".") && base.endsWith(".tag.tmp"));
    assert.ok(base.length <= 10 + 100);

    const src = path.join(dir, "src.txt");
    const dst = path.join(dir, "dst.txt");
    fs.writeFileSync(src, "v1");
    replaceFileSync(src, dst);
    assert.equal(fs.readFileSync(dst, "utf8"), "v1");

    fs.writeFileSync(src, "v2");
    await assert.rejects(
      () => replaceFileAsync(src, dst, undefined, () => false),
      error => error?.code === "YAN_STALE"
    );
    assert.equal(fs.readFileSync(dst, "utf8"), "v1");
    await replaceFileAsync(src, dst, undefined, () => true);
    assert.equal(fs.readFileSync(dst, "utf8"), "v2");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("server/sse-parse.js frames on blank lines across split CRLF and bounds events", () => {
  const seen = [];
  const errors = [];
  const parser = createSseParser({
    limit: 64,
    defaultEvent: "message",
    onEvent: (event, data) => seen.push([event, data]),
    onError: message => errors.push(message)
  });
  parser.push("event: alpha\r\ndata: line1\r");
  parser.push("\ndata: line2\r\n\r");
  assert.equal(seen.length, 0);
  parser.push("\n");
  assert.deepEqual(seen, [["alpha", "line1\nline2"]]);
  parser.push("data: tail-without-blank");
  parser.flush();
  assert.deepEqual(seen[1], ["message", "tail-without-blank"]);
  assert.equal(errors.length, 0);

  const bounded = [];
  const overflow = createSseParser({
    limit: 10,
    flushTrailing: false,
    onEvent: (e, d) => bounded.push([e, d]),
    onError: message => errors.push(message)
  });
  overflow.push("data: 12345678901\n\n");
  assert.equal(bounded.length, 0);
  assert.equal(errors.length, 1);

  const partial = [];
  const noFlush = createSseParser({
    limit: 64,
    flushTrailing: false,
    onEvent: (e, d) => partial.push([e, d]),
    onError: () => {}
  });
  noFlush.push("data: incomplete");
  noFlush.flush();
  assert.equal(partial.length, 0);
});

test("translateSse waits for blank-line boundary on multiline data frames", async () => {
  const events = [];
  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode('event: msg\ndata: {"a":\n'));
      controller.enqueue(enc.encode("data: 1}\n\ndata: [DONE]\n\n"));
      controller.close();
    }
  }).pipeThrough(
    translateSse("test-model", (out, data, event) => {
      events.push([event, data]);
      out.done();
    })
  );
  const reader = stream.getReader();
  let output = "";
  const dec = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += dec.decode(value, { stream: true });
  }
  assert.deepEqual(events, [["msg", { a: 1 }]]);
  assert.match(output, /\[DONE\]/);
});

test("readLimitedJson handles ok, invalid JSON, and truncated bodies", async () => {
  const ok = await readLimitedJson(new Response('{"ok":true}', { status: 200 }), { limit: 100 });
  assert.equal(ok.truncated, false);
  assert.equal(ok.parseError, null);
  assert.deepEqual(ok.data, { ok: true });

  const bad = await readLimitedJson(new Response("not-json", { status: 200 }), { limit: 100 });
  assert.equal(bad.truncated, false);
  assert.equal(bad.data, null);
  assert.ok(bad.parseError);

  const big = await readLimitedJson(new Response(JSON.stringify({ x: "a".repeat(200) }), { status: 200 }), { limit: 32 });
  assert.equal(big.truncated, true);
  assert.equal(big.data, null);
});

test("sandbox scanCommand reuses rawScanned when unchanged and accepts { scan }", () => {
  const workdir = process.platform === "win32" ? "C:\\proj" : "/proj";
  const storeRoot = process.platform === "win32" ? "C:\\yan" : "/yan";
  const cmd = "echo hello > out.txt";
  const scan = scanCommand(cmd);
  assert.equal(scan.rawScanned, scan.scanned);
  assert.equal(outsideWorkWriteWhy(cmd, { workdir, scan }), null);
  assert.equal(screenStoreCommand(cmd, storeRoot, workdir, { scan }), null);
  const secretCmd = process.platform === "win32" ? "type C:\\yan\\配置.json" : "cat /yan/配置.json";
  assert.match(String(screenStoreCommand(secretCmd, storeRoot, workdir, { scan: scanCommand(secretCmd) })), /拒绝/);
});

test("mcp transports route outbound HTTP calls through fetchUpstream", () => {
  const source = fs.readFileSync(path.resolve("server/mcp/transports.js"), "utf8");
  assert.doesNotMatch(source, /\bfetch\(/);
  assert.match(source, /fetchUpstream\(/);
});
