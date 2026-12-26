// OpenCode Go 套餐：模型只走 /inference/go 这一路（Console 的 /inference/openai 走余额），且要求每个对话带稳定的 x-opencode-session。
// 这里验证页面把会话标识按对话带出来，桥接只对 Go 端点加这个头，别家不受影响。
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { createRequire } from "node:module";
import http from "node:http";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const createModel = require("../../server/model/index.js");
const model = createModel({ home: () => "test/.tmp/opencode-session" });
const chat = model.routes["POST /api/chat"];

let sent = null;
let nextRedirect = false;
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  sent = { url: String(url), headers: /** @type {any} */ (init?.headers) || {}, redirect: init?.redirect };
  if (String(url).endsWith("/models"))
    return Response.json({
      data: [
        { id: "m", type: "chat" },
        { id: "decision", type: "decision" },
        { id: "embedding", type: "embedding" },
        { id: "unknown" },
        { id: "image", type: "image" }
      ]
    });
  if (nextRedirect) {
    nextRedirect = false;
    return new Response(null, { status: 307, headers: { Location: "https://relay.test/v1" } });
  }
  return new Response('data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n', {
    headers: { "content-type": "text/event-stream" }
  });
};

class Res extends Writable {
  constructor() {
    super();
    this.headersSent = false;
    this.status = 0;
    this.headers = {};
    this.chunks = [];
  }
  setHeader(name, value) {
    this.headers[String(name).toLowerCase()] = value;
  }
  writeHead(status, headers = {}) {
    this.status = status;
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
    this.headersSent = true;
    return this;
  }
  _write(chunk, encoding, done) {
    this.chunks.push(Buffer.from(chunk));
    done();
  }
  get text() {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

async function ask(profile, extra = {}) {
  const res = new Res();
  const body = { profile, messages: [{ role: "user", content: "你好" }], ...extra };
  await chat(Readable.from([Buffer.from(JSON.stringify(body))]), res);
  return res;
}

const GO_BASE = "https://opencode.ai/inference/go/openai/v1";
const goProfile = (extra = {}) => ({ baseUrl: GO_BASE, model: "deepseek-v4.1-flash", apiKey: "oc_sk_test", ...extra });

test("Go 端点：带着页面给的会话标识发出，同一对话两次相同", async () => {
  const first = await ask(goProfile(), { sessionId: "ses_yan_abc123" });
  assert.equal(first.status, 200, first.text);
  assert.equal(sent.url, `${GO_BASE}/chat/completions`);
  assert.equal(sent.headers["x-opencode-session"], "ses_yan_abc123");
  assert.equal(sent.headers.Authorization, "Bearer oc_sk_test");
  await ask(goProfile(), { sessionId: "ses_yan_abc123" });
  assert.equal(sent.headers["x-opencode-session"], "ses_yan_abc123", "同一对话重发仍是同一个会话");
  await ask(goProfile(), { sessionId: "ses_yan_def456" });
  assert.equal(sent.headers["x-opencode-session"], "ses_yan_def456", "换了对话换会话");
});

test("Go 端点：页面没给会话标识时兜底一个非空值，不能让上游回 MissingSessionID", async () => {
  const res = await ask(goProfile());
  assert.equal(res.status, 200, res.text);
  assert.match(String(sent.headers["x-opencode-session"] || ""), /^ses_yan_[0-9a-f-]{8,}$/i);
});

test("Console 余额端点与普通中转不加 Go 的会话头", async () => {
  await ask(
    { baseUrl: "https://opencode.ai/inference/openai/v1", model: "deepseek-v4.1-flash", apiKey: "oc_sk_test" },
    { sessionId: "ses_yan_abc123" }
  );
  assert.equal("x-opencode-session" in sent.headers, false);
  await ask({ baseUrl: "https://relay.test/v1", model: "gpt-x", apiKey: "sk-test" }, { sessionId: "ses_yan_abc123" });
  assert.equal("x-opencode-session" in sent.headers, false);
});

test("页面请求体：同一对话的主答与辅助请求共用一个会话标识，不把不可见字符带给上游", async () => {
  const calls = [];
  const f = load(["requestChat", `setBridge: fn => { bridgeFetch = async (path, body) => { fn(path, body); return { ok: true }; }; }`]);
  f.setBridge((path, body) => calls.push({ path, body: JSON.parse(body) }));
  const profile = { id: "p1", name: "opencode go", model: "deepseek-v4.1-flash", baseUrl: GO_BASE, apiKey: "k", api: "openai" };
  await f.requestChat(profile, [{ role: "user", content: "问" }], undefined, { conversationId: "c1deadbeef" });
  await f.requestChat(profile, [{ role: "user", content: "拟题" }], undefined, { conversationId: "c1deadbeef", maxTokens: 100 });
  await f.requestChat(profile, [{ role: "user", content: "审查" }], undefined, { systemPrompt: "" });
  assert.equal(calls[0].path, "/api/chat");
  assert.equal(calls[0].body.sessionId, "ses_yan_c1deadbeef");
  assert.equal(calls[1].body.sessionId, calls[0].body.sessionId, "同对话的拟题与压缩沿用同一会话");
  assert.equal(calls[2].body.sessionId, "ses_yan_profile_p1", "不属于对话的请求按模型配置给稳定标识");
  assert.equal(calls[0].body.profile.sessionId, undefined, "会话标识是单次请求的参数，不混进模型身份");
});

test("桥接只收安全的会话字符并限长", async () => {
  await ask(goProfile(), { sessionId: "ses_yan_abc\r\nX-Evil: 1" + "x".repeat(300) });
  const got = String(sent.headers["x-opencode-session"] || "");
  assert.ok(got.length <= 128);
  assert.match(got, /^[\w.-]+$/);
});

test("同一端点能力与协议正交：OpenAI 和 Anthropic 对话皆带会话头、自报身份，不跟随重定向", async () => {
  for (const api of ["openai", "anthropic"]) {
    const baseUrl = "https://opencode.ai/inference/go/" + api + "/v1";
    await ask(goProfile({ api, baseUrl }), { sessionId: "ses_yan_abc123" });
    assert.equal(sent.headers["x-opencode-session"], "ses_yan_abc123");
    assert.match(sent.headers["User-Agent"], /^Yan\//);
    assert.equal(sent.redirect, "manual");
    assert.equal(sent.url, baseUrl + "/" + (api === "openai" ? "chat/completions" : "messages"));
  }
});

test("会话能力只匹配受信 HTTPS Go 端点，不猜子域、相似路径、明文协议或其他中转", async () => {
  for (const baseUrl of [
    "https://opencode.ai/inference/openai/v1",
    "https://relay.test/v1",
    "http://opencode.ai/inference/go/openai/v1",
    "https://mock.opencode.ai/inference/go/openai/v1",
    "https://opencode.ai.evil.test/inference/go/openai/v1",
    "https://opencode.ai/inference/good/v1"
  ]) {
    await ask(goProfile({ baseUrl }), { sessionId: "ses_yan_abc123" });
    assert.equal(sent.headers["x-opencode-session"], undefined, baseUrl);
    assert.equal(sent.redirect, "manual");
  }
});

test("列模型不带对话会话头；非规范值不会清洗碰撞成另一会话", async () => {
  const modelRoute = model.routes["POST /api/models"];
  const res = new Res();
  await modelRoute(Readable.from([Buffer.from(JSON.stringify({ profile: goProfile() }))]), res);
  assert.equal(res.status, 200);
  assert.match(sent.url, /\/models$/);
  assert.equal(sent.headers["x-opencode-session"], undefined);
  await ask(goProfile(), { sessionId: "abc:def" });
  const id = sent.headers["x-opencode-session"];
  await ask(goProfile(), { sessionId: "abc:def" });
  assert.equal(sent.headers["x-opencode-session"], id);
  await ask(goProfile(), { sessionId: "abcdef" });
  assert.notEqual(sent.headers["x-opencode-session"], id);
});

test("实际 HTTP 307 不会把会话标识转交另一源", async () => {
  const { chatTransport } = require("../../server/model/chat-transport.js");
  const fetchUpstream = require("../../server/model/upstream.js");
  const mockFetch = globalThis.fetch;
  let received = 0;
  const dest = http.createServer((_req, res) => {
    received++;
    res.end("unexpected");
  });
  const source = http.createServer((_req, res) => {
    res.writeHead(307, { location: "http://127.0.0.1:" + dest.address().port + "/next" });
    res.end();
  });
  await new Promise(resolve => dest.listen(0, "127.0.0.1", resolve));
  await new Promise(resolve => source.listen(0, "127.0.0.1", resolve));
  try {
    globalThis.fetch = nativeFetch;
    const options = chatTransport(GO_BASE + "/chat/completions", { sessionId: "synthetic-session" }, {});
    const blocked = await fetchUpstream("http://127.0.0.1:" + source.address().port + "/first", { method: "POST", ...options, body: "{}" });
    assert.equal(blocked.status, 307);
    assert.equal(received, 0);
  } finally {
    globalThis.fetch = mockFetch;
    await Promise.all([new Promise(resolve => source.close(resolve)), new Promise(resolve => dest.close(resolve))]);
  }
});

test("端点发生重定向时桥接回明确终止错误而非502重试", async () => {
  nextRedirect = true;
  const res = await ask(goProfile());
  assert.equal(res.status, 400);
  assert.match(res.text, /重定向/);
});

test("Go 两种协议统一列官方目录，依据明确类型过滤，不用模型名猜用途", async () => {
  const modelRoute = model.routes["POST /api/models"];
  for (const api of ["openai", "anthropic"]) {
    const profile = goProfile({ api, baseUrl: "https://opencode.ai/inference/go/" + api + "/v1" });
    const res = new Res();
    await modelRoute(Readable.from([Buffer.from(JSON.stringify({ profile }))]), res);
    assert.equal(res.status, 200);
    assert.equal(sent.url, "https://opencode.ai/inference/go/v1/models");
    assert.deepEqual(JSON.parse(res.text).models, ["m", "unknown"]);
    const image = new Res();
    await modelRoute(Readable.from([Buffer.from(JSON.stringify({ profile, kind: "image" }))]), image);
    assert.deepEqual(JSON.parse(image.text).models, ["image"]);
  }
  const res = new Res();
  await modelRoute(Readable.from([Buffer.from(JSON.stringify({ profile: goProfile({ baseUrl: "https://relay.test/v1" }) }))]), res);
  assert.deepEqual(JSON.parse(res.text).models, ["m", "decision", "embedding", "unknown", "image"]);
});

// No vendor entry is needed for a new endpoint. The declaration stores no arbitrary header value.
const declared = (baseUrl, api, sessionHeader = "x-new-vendor-session-id", identifyClient = true) => ({
  baseUrl,
  api,
  sessionHeader,
  identifyClient,
  headerValue: "ignored"
});

test("未知端点显式声明会话能力，两种协议共用同一路且无厂商匹配", async () => {
  for (const api of ["openai", "anthropic"]) {
    const baseUrl = "https://new-provider.example/v1";
    const profile = goProfile({ api, baseUrl, chatTransport: declared(baseUrl, api) });
    const response = await ask(profile, { sessionId: "ses_yan_same" });
    assert.equal(response.status, 200, response.text);
    assert.equal(sent.headers["x-new-vendor-session-id"], "ses_yan_same");
    assert.match(sent.headers["User-Agent"], /^Yan\//);
    assert.equal(sent.redirect, "manual");
    assert.equal(sent.headers.headerValue, undefined);
    await ask(profile, { sessionId: "ses_yan_same" });
    assert.equal(sent.headers["x-new-vendor-session-id"], "ses_yan_same");
    await ask(profile, { sessionId: "ses_yan_other" });
    assert.equal(sent.headers["x-new-vendor-session-id"], "ses_yan_other");
    const models = new Res();
    await model.routes["POST /api/models"](Readable.from([Buffer.from(JSON.stringify({ profile }))]), models);
    assert.equal(models.status, 200);
    assert.equal(sent.headers["x-new-vendor-session-id"], undefined);
    assert.equal(sent.headers["User-Agent"], undefined);
  }
});

test("显式设置只绑定原来的地址和协议，改地址、改接口、普通端点或明文地址不带会话头", async () => {
  const baseUrl = "https://new-provider.example/v1";
  for (const profile of [
    goProfile({ api: "openai", baseUrl: "https://other.example/v1", chatTransport: declared(baseUrl, "openai") }),
    goProfile({ api: "openai", baseUrl: baseUrl + "/another", chatTransport: declared(baseUrl, "openai") }),
    goProfile({ api: "anthropic", baseUrl, chatTransport: declared(baseUrl, "openai") }),
    goProfile({ api: "openai", baseUrl }),
    goProfile({
      api: "openai",
      baseUrl: "http://new-provider.example/v1",
      chatTransport: declared("http://new-provider.example/v1", "openai")
    })
  ]) {
    await ask(profile, { sessionId: "ses_yan_test" });
    assert.equal(sent.headers["x-new-vendor-session-id"], undefined);
    assert.equal(sent.headers["User-Agent"], undefined);
    assert.equal(sent.redirect, "manual");
  }
});

test("拒绝非会话头，包括认证、代理、内部标记及 CRLF，不向上游发送", async () => {
  const baseUrl = "https://new-provider.example/v1";
  for (const bad of [
    "Authorization",
    "Cookie",
    "Host",
    "Proxy-Authorization",
    "x-api-key",
    "x-yan-test-session",
    "x-abc-session\r\nCookie: leak"
  ]) {
    sent = null;
    const res = await ask(goProfile({ api: "openai", baseUrl, chatTransport: declared(baseUrl, "openai", bad) }));
    assert.equal(res.status, 400, bad);
    assert.equal(sent, null, bad);
  }
});

test("页面声明、保存/装载及请求均绑定同一个端点；无声明不改变原请求", async () => {
  const f = load([
    "configureChatTransport",
    "profileChatTransport",
    "normalizeStoreData",
    "requestChat",
    "setBridge: fn => { bridgeFetch = async (path, body) => { fn(path, body); return { ok: true }; }; }"
  ]);
  const calls = [];
  f.setBridge((_path, body) => calls.push(JSON.parse(body)));
  const p = goProfile({ id: "custom", name: "custom", api: "openai", baseUrl: "https://unknown.example/v1" });
  assert.equal(f.configureChatTransport(p, "X-New-Vendor-Session-Id", true), true);
  assert.equal(f.profileChatTransport(p).sessionHeader, "x-new-vendor-session-id");
  const restored = f.normalizeStoreData({ profiles: [p] }).profiles[0];
  await f.requestChat(restored, [{ role: "user", content: "test" }], undefined, { conversationId: "synthetic" });
  assert.deepEqual(calls.at(-1).profile.chatTransport, f.profileChatTransport(p));
  assert.equal(calls.at(-1).sessionId, "ses_yan_synthetic");
  restored.baseUrl = "https://other.example/v1";
  await f.requestChat(restored, [{ role: "user", content: "test" }]);
  assert.equal(calls.at(-1).profile.chatTransport, undefined);
  assert.equal(f.configureChatTransport(restored, "Cookie", true), false);
  assert.equal(restored.chatTransport, undefined);
  assert.equal(f.configureChatTransport(restored, "", false), true);
  assert.equal(restored.chatTransport, undefined);
  restored.baseUrl = "http://ordinary.example/v1";
  assert.equal(f.configureChatTransport(restored, "x-session-id", false), false);
});

test("实际 HTTP 对话和模型目录：未知回环端点能收到会话头，两协议可用，跨源307不转交", async () => {
  const mockFetch = globalThis.fetch;
  let transferred = 0,
    redirected = false;
  const received = [];
  const dest = http.createServer((_req, res) => {
    transferred++;
    res.end("unexpected");
  });
  const source = http.createServer((req, res) => {
    received.push({ url: req.url, headers: req.headers });
    req.resume();
    if (redirected) {
      res.writeHead(307, { location: "http://127.0.0.1:" + dest.address().port + "/other" });
      return res.end();
    }
    if (req.url.endsWith("/models")) {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ data: [{ id: "m" }] }));
    }
    res.setHeader("content-type", "text/event-stream");
    if (req.url.endsWith("/messages"))
      return res.end(
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ok"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
      );
    res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => dest.listen(0, "127.0.0.1", resolve));
  await new Promise(resolve => source.listen(0, "127.0.0.1", resolve));
  try {
    globalThis.fetch = nativeFetch;
    const baseUrl = "http://127.0.0.1:" + source.address().port + "/v1";
    for (const api of ["openai", "anthropic"]) {
      const profile = goProfile({ api, baseUrl, chatTransport: declared(baseUrl, api, "x-session-id", true) });
      const chatReply = await ask(profile, { sessionId: "ses_yan_local" });
      assert.equal(chatReply.status, 200, chatReply.text);
      assert.match(chatReply.text, /"content":"ok"/);
      assert.equal(received.at(-1).headers["x-session-id"], "ses_yan_local");
      assert.match(received.at(-1).headers["user-agent"], /^Yan\//);
      const models = new Res();
      await model.routes["POST /api/models"](Readable.from([Buffer.from(JSON.stringify({ profile }))]), models);
      assert.equal(models.status, 200);
      assert.equal(received.at(-1).headers["x-session-id"], undefined);
    }
    redirected = true;
    const reply = await ask(goProfile({ api: "openai", baseUrl, chatTransport: declared(baseUrl, "openai", "x-session-id", true) }), {
      sessionId: "ses_yan_local"
    });
    assert.equal(reply.status, 400);
    assert.equal(transferred, 0);
  } finally {
    globalThis.fetch = mockFetch;
    await Promise.all([new Promise(resolve => source.close(resolve)), new Promise(resolve => dest.close(resolve))]);
  }
});

test("会话头与客户端身份可独立声明，内置预设留空时不变", async () => {
  const baseUrl = "https://new-provider.example/v1";
  await ask(goProfile({ api: "openai", baseUrl, chatTransport: declared(baseUrl, "openai", "x-session-id", false) }), {
    sessionId: "ses_yan_one"
  });
  assert.equal(sent.headers["x-session-id"], "ses_yan_one");
  assert.equal(sent.headers["User-Agent"], undefined);
  assert.equal(sent.redirect, "manual");
  await ask(goProfile({ api: "openai", baseUrl, chatTransport: declared(baseUrl, "openai", "", true) }), { sessionId: "ses_yan_one" });
  assert.equal(sent.headers["x-session-id"], undefined);
  assert.match(sent.headers["User-Agent"], /^Yan\//);
  assert.equal(sent.redirect, "manual");
  await ask(goProfile({ api: "openai", chatTransport: declared(GO_BASE, "openai", "", false) }), { sessionId: "ses_yan_one" });
  assert.equal(sent.headers["x-opencode-session"], "ses_yan_one");
  assert.match(sent.headers["User-Agent"], /^Yan\//);
});
