import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const sandbox = require("../../server/sandbox.js");
const createUsage = require("../../server/usage.js");

test("sandbox.scanCommand 复用词法扫描结果，与单独调用结果一致", () => {
  const cmds = [
    "echo hello",
    "git push origin main",
    "curl -X POST https://example.com/upload -d @a.txt",
    "Remove-Item -Recurse -Force C:\\Windows\\System32\\foo",
    "curl http://127.0.0.1:8787/api/bootstrap",
    "Set-Content \\\\host\\share\\out.txt hi"
  ];
  for (const cmd of cmds) {
    const scan = sandbox.scanCommand(cmd);
    assert.equal(sandbox.screenUnreviewable(cmd, { scan }), sandbox.screenUnreviewable(cmd));
    assert.deepEqual(sandbox.egressOf(cmd, { scan }), sandbox.egressOf(cmd));
    assert.equal(sandbox.screenLoose(cmd, { scan }), sandbox.screenLoose(cmd));
    assert.equal(sandbox.screenAutoReview(cmd, { workdir: os.tmpdir(), scan }), sandbox.screenAutoReview(cmd, { workdir: os.tmpdir() }));
    assert.equal(sandbox.screenCommand(cmd, os.tmpdir(), { scan }), sandbox.screenCommand(cmd, os.tmpdir()));
  }
});

test("server/usage.js 批量去重使用 Set 且正确截断 batches 至 10000 条", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-usage-set-"));
  const file = path.join(dir, "用量.json");
  try {
    const existingBatches = Array.from({ length: 9998 }, (_, i) => `old-${i}`);
    fs.writeFileSync(file, JSON.stringify({ 言: "用量", days: {}, batches: existingBatches }));
    const usage = createUsage({ file: () => file });
    const req = (method, route, body) =>
      new Promise(resolve => {
        const res = {
          headersSent: false,
          writableEnded: false,
          statusCode: 200,
          headers: {},
          setHeader(k, v) {
            this.headers[k] = v;
          },
          writeHead(code, h) {
            this.statusCode = code;
            Object.assign(this.headers, h);
          },
          end(data) {
            this.writableEnded = true;
            resolve({ status: this.statusCode, body: JSON.parse(String(data || "{}")) });
          }
        };
        const stream = Readable.from([Buffer.from(JSON.stringify(body))]);
        usage.routes[`${method} ${route}`](stream, res);
      });
    const r1 = req("POST", "/api/usage/add", { batchId: "old-5", items: [{ day: "2026-12-23", kind: "main", amount: 10 }] });
    const r2 = req("POST", "/api/usage/add", { batchId: "new-1", items: [{ day: "2026-12-23", kind: "main", amount: 20 }] });
    const r3 = req("POST", "/api/usage/add", { batchId: "new-1", items: [{ day: "2026-12-23", kind: "main", amount: 20 }] });
    const r4 = req("POST", "/api/usage/add", { batchId: "new-2", items: [{ day: "2026-12-23", kind: "main", amount: 30 }] });
    const r5 = req("POST", "/api/usage/add", { batchId: "new-3", items: [{ day: "2026-12-23", kind: "main", amount: 40 }] });
    const out = await Promise.all([r1, r2, r3, r4, r5]);
    assert.equal(out[0].body.duplicate, true);
    assert.equal(out[2].body.duplicate, true);
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(saved.days["2026-12-23"].main, 90);
    assert.equal(saved.batches.length, 10000);
    assert.equal(saved.batches.at(-1), "new-3");
    assert.equal(saved.batches.includes("old-0"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("messageSig 忽略顶层 UI 开合字段且对内容变化敏感", () => {
  const { messageSig } = load(["messageSig"]);
  const base = { id: "m1", role: "assistant", status: "complete", content: "hi", timestamp: 1, modelName: "m" };
  const toggled = {
    ...base,
    toolsOpen: true,
    toolsTouched: true,
    reasoningOpen: true,
    reasoningTouched: true,
    firstThoughtOpen: false,
    showCompacted: true
  };
  assert.equal(messageSig(base, null), messageSig(toggled, null));
  assert.notEqual(messageSig(base, null), messageSig({ ...base, content: "hello" }, null));
});

test("rebuildDelimited 保留末尾换行且不带回被删记录", () => {
  const { rebuildDelimited } = load(["rebuildDelimited"]);
  const text = "a,1\r\nb,2\r\nc,3\r\n";
  const spans = [
    [0, 3],
    [5, 8],
    [10, 13]
  ];
  assert.equal(rebuildDelimited(text, spans, [{ index: 0, text: "a,1" }], true), "a,1\r\n");
  assert.equal(
    rebuildDelimited(
      text,
      spans,
      [
        { index: 0, text: "a,1" },
        { index: 2, text: "c,9" }
      ],
      true
    ),
    "a,1\nc,9\r\n"
  );
});

test("syncParts 支持 raw 字段单独比对引用/内容", () => {
  const { syncParts } = load(["syncParts"]);
  let paints = 0;
  const child = {
    _part: "main",
    _sig: "false",
    _raw: "hello",
    nextElementSibling: null,
    remove() {}
  };
  const host = {
    children: [child],
    firstElementChild: child,
    insertBefore() {}
  };
  const makePart = (sig, raw) => ({
    key: "main",
    sig,
    raw,
    html: () => "<div></div>",
    paint: () => {
      paints += 1;
    }
  });
  syncParts(host, [makePart("false", "hello")]);
  assert.equal(paints, 0);
  syncParts(host, [makePart("false", "hello world")]);
  assert.equal(paints, 1);
  syncParts(host, [makePart("true", "hello world")]);
  assert.equal(paints, 2);
});
