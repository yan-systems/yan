import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const MB = 1024 * 1024;
const profile = { id: "model", api: "openai", model: "test", baseUrl: "http://localhost:1234/v1", apiKey: "fixture" };

test("两轮分别带四张图，整份请求超限：不向桥接发送，也不作网络重试", async () => {
  const { requestPatiently, describeResponseError } = load(["requestPatiently", "describeResponseError"]);
  const oldFetch = globalThis.fetch;
  let fetches = 0,
    retries = 0;
  globalThis.fetch = async () => {
    fetches++;
    return new Response("{}");
  };
  try {
    const part = { type: "image_url", image_url: { url: "data:image/png;base64," + "A".repeat(4197040), detail: "auto" } };
    const messages = [
      { role: "user", content: Array(4).fill(part) },
      { role: "assistant", content: "看到了" },
      { role: "user", content: Array(4).fill(part) }
    ];
    const response = await requestPatiently(profile, messages, undefined, { onRetry: () => retries++ });
    assert.equal(response.status, 413);
    assert.match(await describeResponseError(response), /减少附件或压缩前文/);
    assert.equal(fetches, 0);
    assert.equal(retries, 0);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("请求体按 UTF-8 字节而非字数限制，恰好 32 MiB 允许、超一字节拒绝", async () => {
  const { bridgeFetch } = load(["bridgeFetch"]);
  const oldFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (path, options) => {
    sent.push({ path, bytes: new Blob([options.body]).size });
    return new Response("{}");
  };
  try {
    const chinese = JSON.stringify({ content: "中".repeat(12 * MB) });
    assert.ok(chinese.length < 32 * MB);
    assert.equal((await bridgeFetch("/api/chat", chinese)).status, 413);
    const exact = JSON.stringify("x".repeat(32 * MB - 2));
    assert.equal((await bridgeFetch("/api/chat", exact)).status, 200);
    assert.equal((await bridgeFetch("/api/chat", exact + " ")).status, 413);
    assert.deepEqual(sent, [{ path: "/api/chat", bytes: 32 * MB }]);
  } finally {
    globalThis.fetch = oldFetch;
  }
});
