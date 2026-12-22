import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Readable, Writable } from "node:stream";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const createModel = require("../../server/model/index.js");
const { responsesToOpenAiStream } = require("../../server/model/chatgpt.js");
const chat = createModel({ home: () => "test/.tmp/protocol-refusal" }).routes["POST /api/chat"];
const { readSse } = load(["readSse"]);
const event = data => `data: ${JSON.stringify(data)}\n\n`;
const done = "data: [DONE]\n\n";
const block = (delta, finish_reason = null) => event({ choices: [{ delta, finish_reason }] });

class Res extends Writable {
  constructor() {
    super();
    this.headersSent = false;
    this.status = 0;
    this.chunks = [];
  }
  setHeader() {}
  writeHead(status) {
    this.status = status;
    this.headersSent = true;
    return this;
  }
  _write(chunk, encoding, callback) {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }
}
async function gateway(wire, type) {
  const old = globalThis.fetch;
  globalThis.fetch = async () => new Response(wire, { headers: { "content-type": type } });
  try {
    const res = new Res();
    const body = { profile: { baseUrl: "http://relay.test/v1", model: "fixture" }, messages: [{ role: "user", content: "fixture" }] };
    await chat(Readable.from([Buffer.from(JSON.stringify(body))]), res);
    assert.equal(res.status, 200);
    return new Response(Buffer.concat(res.chunks));
  } finally {
    globalThis.fetch = old;
  }
}
async function refusal(response) {
  const assistant = { content: "" };
  await assert.rejects(readSse(response, assistant, { live: false }), error => error.finish === "refusal");
  assert.equal(assistant.content, "Request declined.");
}

test("OpenAI 整份与流式的 refusal 原文均可见，stop 不冒充普通完成", async () => {
  const json = { choices: [{ message: { role: "assistant", refusal: "Request declined." }, finish_reason: "stop" }] };
  await refusal(await gateway(JSON.stringify(json), "application/json"));
  await refusal(await gateway(block({ refusal: "Request " }) + block({ refusal: "declined." }, "stop") + done, "text/event-stream"));
});

test("Responses 拒绝 delta 和 done 共用前端判据，整份 done 不重复", async () => {
  const first = { type: "response.refusal.delta", item_id: "item", content_index: 0, delta: "Request " };
  const second = { ...first, delta: "declined." };
  const final = { type: "response.refusal.done", item_id: "item", content_index: 0, refusal: "Request declined." };
  const completed = {
    type: "response.completed",
    response: { status: "completed", usage: { input_tokens: 2, output_tokens: 2, total_tokens: 4 } }
  };
  for (const events of [
    [first, second, final, completed],
    [final, completed]
  ]) {
    const upstream = new Response(events.map(event).join("")).body.pipeThrough(responsesToOpenAiStream("fixture"));
    await refusal(new Response(upstream));
  }
});

test("已明确拒绝的流断开，也不续写；普通 stop 仍正常", async () => {
  await refusal(new Response(block({ refusal: "Request declined." })));
  const assistant = { content: "" };
  await readSse(new Response(block({ content: "Normal answer." }, "stop") + done), assistant, { live: false });
  assert.equal(assistant.content, "Normal answer.");
});
