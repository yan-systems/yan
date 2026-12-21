import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("卷宗里 0 字节的文本文件：read_document 当作无文本，不报「取回失败」", async () => {
  const f = load([
    "TOOLS",
    `setup: () => {
      archiveEntries = [{ name: "空.txt", path: "空.txt", size: 0, modifiedAt: 1 }];
      archiveFile = () => "空.txt";
      localFileUrl = file => "/api/archive/file?file=" + encodeURIComponent(file);
      stampOf = async () => "";
    }`
  ]);
  f.setup();
  const original = globalThis.fetch;
  // 桥接的 sendFile 对空文件的任何有效 Range 回 416 + bytes */0（见 server/http.js）
  globalThis.fetch = async (_url, options) =>
    options?.headers?.Range
      ? new Response(null, { status: 416, headers: { "content-range": "bytes */0" } })
      : new Response("", { status: 200 });
  try {
    const outcome = await f.TOOLS.get("read_document").run({}, { name: "空.txt" }, { conversation: { messages: [] } });
    assert.equal(outcome.ok, false);
    assert.match(outcome.content, /无可读取的文本/);
    assert.equal(outcome.display, "无文本");
  } finally {
    globalThis.fetch = original;
  }
});
