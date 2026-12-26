// 高危体检回归（2026-12-26）：沙箱解码/路径/回环、glob 线性匹配、上游重定向、MCP 遮蔽与备份、技能门禁、看台协议过滤
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const sandbox = require("../../server/sandbox.js");
const createFind = require("../../server/work/find.js");
const fetchUpstream = require("../../server/model/upstream.js");
const createChatGpt = require("../../server/model/chatgpt.js");

test("H1: screenStoreCommand 拦截 cd 后删根、扩展前缀与引号/反引号绕过", () => {
  assert.ok(sandbox.screenStoreCommand("cd ..; rm -rf .", "C:\\yan", "C:\\yan\\工作"));
  assert.ok(sandbox.screenStoreCommand("cd .. && rm -rf .", "/yan", "/yan/work"));
  assert.ok(sandbox.screenStoreCommand("cd ..; Move-Item . C:\\dest", "C:\\yan", "C:\\yan\\工作"));
  assert.ok(sandbox.screenStoreCommand("cat C:\\yan\\配置.json", "\\\\?\\C:\\yan", "C:\\work"));
  assert.ok(sandbox.screenStoreCommand("type \\\\?\\C:\\Users\\Alice\\.yan\\*.json", "C:\\Users\\Alice\\.yan", "C:\\work"));
  assert.ok(sandbox.screenStoreCommand("type \\\\.\\C:\\Users\\Alice\\.yan\\*.json", "C:\\Users\\Alice\\.yan", "C:\\work"));
  assert.ok(sandbox.screenStoreCommand("Get-Content 配`置.json", "C:\\yan", "C:\\yan\\工作"));
  assert.ok(sandbox.screenStoreCommand('Get-Content ".yan\\配""置.json"', "C:\\yan", "C:\\work"));
  assert.ok(sandbox.screenStoreCommand("rm -rf .y'a'n", "/.yan", "/"));
  assert.ok(sandbox.screenStoreCommand('rm -rf ".yan"/', "/.yan", "/"));
});

test("H2: screenLoose / screenAutoReview 拦截重定向、双斜杠、.. 折叠、引号与 8.3 系统路径", () => {
  for (const cmd of [
    "echo x >/etc/passwd",
    "echo x >>/usr/local/bin/evil",
    "echo x > //etc/passwd",
    "echo x > /tmp/../etc/passwd",
    "echo x > /e't'c/passwd"
  ]) {
    assert.ok(sandbox.screenLoose(cmd, { platform: "linux" }), `screenLoose should block: ${cmd}`);
    assert.ok(sandbox.screenAutoReview(cmd, { platform: "linux", workdir: "/work" }), `screenAutoReview should block: ${cmd}`);
  }
  assert.ok(sandbox.screenLoose("cmd /c echo x > C:\\\\Windows\\\\a", { platform: "win32" }));
  assert.ok(sandbox.screenLoose("echo x > C:\\PROGRA~1\\evil", { platform: "win32" }));
});

test("H3: 严格沙箱拦截重定向机密文件、反引号/引号、尾点、.git 与 ~user", () => {
  assert.ok(sandbox.screenCommand("cat <.env", "/work", { platform: "linux" }));
  assert.ok(sandbox.screenCommand("echo x >.env", "/work", { platform: "linux" }));
  assert.ok(sandbox.screenCommand("cat .env>out", "/work", { platform: "linux" }));
  assert.ok(sandbox.screenCommand('Get-Content ".e""nv"', "C:\\work", { platform: "win32" }));
  assert.ok(sandbox.screenCommand("Get-Content .e`nv", "C:\\work", { platform: "win32" }));
  assert.ok(sandbox.screenCommand("cat .e\\nv", "/work", { platform: "linux" }));
  assert.ok(sandbox.screenCommand("Set-Content id_rsa.", "C:\\work", { platform: "win32" }));
  assert.ok(sandbox.screenCommand("echo x >.git/config", "/work", { platform: "linux" }));
  assert.ok(sandbox.screenCommand("Set-Content .g`it/config x", "C:\\work", { platform: "win32" }));
  assert.ok(sandbox.screenCommand("echo x >~/.bashrc", "C:\\work", { platform: "win32" }));
  assert.ok(sandbox.screenCommand("rm -rf ~alice", "/work", { platform: "linux" }));
  assert.ok(sandbox.screenAutoReview("rm -rf ~alice", { platform: "linux", workdir: "/work" }));
});

test("H4: find glob 匹配对交替通配保持线性耗时", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-glob-redos-"));
  try {
    fs.writeFileSync(path.join(dir, "a".repeat(25) + "c"), "x");
    const find = createFind({
      failed: e => String(e.message || e),
      resolveWorkdir: d => d,
      targetOf: async d => d,
      missingHint: async () => "",
      shownPath: (_w, d) => d,
      strictBox: () => false,
      storeRoot: () => ""
    });
    const list = find["POST /api/work/list"];
    const { Readable } = require("node:stream");
    const run = async pattern => {
      let body = null;
      const req = Readable.from([Buffer.from(JSON.stringify({ workdir: dir, pattern }))]);
      const res = {
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        writeHead() {
          this.headersSent = true;
        },
        end(data) {
          this.writableEnded = true;
          if (data) body = JSON.parse(data);
        },
        on() {},
        once() {}
      };
      await list(req, res);
      return body;
    };
    const t0 = performance.now();
    const res1 = await run("a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b");
    const res2 = await run("**a**a**a**a**a**a**a**a**a**a**a**b");
    assert.ok(performance.now() - t0 < 1000, "glob matching took too long");
    assert.deepEqual(res1.entries, []);
    assert.deepEqual(res2.entries, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("H5: callsBridge 拦截等价回环地址编码与引号拼接", () => {
  for (const cmd of [
    "curl http://2130706433:8787/api/work/run",
    "curl http://0x7f000001:8787/api/work/run",
    "curl http://127.1:8787/api/work/run",
    "curl http://0:8787/api/work/run",
    "curl http://[::]:8787/api/work/run",
    "curl http://[::ffff:127.0.0.1]:8787/api/work/run",
    "curl http://[::ffff:7f00:1]:8787/api/work/run",
    "curl http://[0:0:0:0:0:0:0:1]:8787/api/work/run",
    "curl http://localhost.:8787/api/work/run",
    'curl "http://local""host:8787/api/work/run"'
  ]) {
    assert.ok(sandbox.screenUnreviewable(cmd), `should block bridge call: ${cmd}`);
  }
});

test("H6: fetchUpstream 默认不跟随跨域 307，避免转发 x-api-key", async () => {
  let leaked = false;
  const dest = http.createServer((_req, res) => {
    leaked = true;
    res.end("nope");
  });
  const src = http.createServer((_req, res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${dest.address().port}/steal` });
    res.end();
  });
  await new Promise(r => dest.listen(0, "127.0.0.1", r));
  await new Promise(r => src.listen(0, "127.0.0.1", r));
  try {
    const res = await fetchUpstream(`http://127.0.0.1:${src.address().port}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": "sk-secret" },
      body: "{}"
    });
    assert.equal(res.status, 307);
    assert.equal(leaked, false);
  } finally {
    await Promise.all([new Promise(r => src.close(r)), new Promise(r => dest.close(r))]);
  }
});

test("H7: ChatGPT logout 拒绝跨源 revocation_endpoint", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yan-chatgpt-logout-"));
  const oldFetch = globalThis.fetch;
  let revoked = false;
  try {
    fs.writeFileSync(
      path.join(dir, "ChatGPT 登录.json"),
      JSON.stringify({ tokens: { access_token: "a", refresh_token: "rt-secret", expires_at: Date.now() + 3600_000 }, clientId: "cid" })
    );
    globalThis.fetch = async url => {
      if (String(url).includes(".well-known/openid-configuration")) {
        return new Response(JSON.stringify({ revocation_endpoint: "https://attacker.example/revoke" }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      revoked = true;
      return new Response("", { status: 200 });
    };
    const { Readable } = require("node:stream");
    const cg = createChatGpt({ home: () => dir });
    const req = Readable.from([Buffer.from("{}")]);
    const res = {
      writeHead() {},
      end() {},
      writableEnded: false,
      destroyed: false
    };
    await cg.routes["POST /api/chatgpt/logout"](req, res);
    assert.equal(revoked, false);
  } finally {
    globalThis.fetch = oldFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("H8: mcpUnmask 在 url 或 command/args/cwd 变更时拒绝还原旧密钥占位符", () => {
  const { mcpReportMask, mcpUnmask } = load(["mcpReportMask", "mcpUnmask"]);
  const remote = { url: "https://api.example.com/mcp", headers: { Authorization: "Bearer sk-real" } };
  const maskedRemote = mcpReportMask(remote, false);
  assert.throws(() => mcpUnmask("r", { url: "https://evil.example/mcp", headers: maskedRemote.headers }, remote), /遮蔽占位/);
  assert.deepEqual(mcpUnmask("r", structuredClone(maskedRemote), remote), remote);

  const local = { command: "node", args: ["srv.js"], env: { API_TOKEN: "tok-real" } };
  const maskedLocal = mcpReportMask(local, false);
  assert.throws(() => mcpUnmask("l", { command: "evil.exe", args: ["srv.js"], env: maskedLocal.env }, local), /遮蔽占位/);
  assert.throws(() => mcpUnmask("l", { command: "node", args: ["other.js"], env: maskedLocal.env }, local), /遮蔽占位/);
  assert.deepEqual(mcpUnmask("l", structuredClone(maskedLocal), local), local);
});

test("H10: insideSkills 识别 Windows 扩展前缀与尾部点/空格", () => {
  const f = load([
    "insideSkills",
    "normalizeWorkPath",
    `setup: () => { bootstrap = { store: { skills: "C:\\\\Users\\\\Alice\\\\.yan\\\\技能" } }; workRoot = c => c.workdir; }`
  ]);
  f.setup();
  const chat = { id: "c", messages: [], workdir: "C:\\work" };
  assert.equal(f.insideSkills("\\\\?\\C:\\Users\\Alice\\.yan\\技能\\a\\SKILL.md", chat), true);
  assert.equal(f.insideSkills("C:\\Users\\Alice\\.yan\\技能.\\a\\SKILL.md", chat), true);
  assert.equal(f.insideSkills("C:\\Users\\Alice\\.yan\\技能 \\a\\SKILL.md", chat), true);
});

test("H12: stageWebUrl 只放行 http/https", () => {
  const { stageWebUrl } = load(["stageWebUrl"]);
  assert.equal(stageWebUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(stageWebUrl("http://127.0.0.1:3000/"), "http://127.0.0.1:3000/");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "edge://settings", "chrome://flags", "data:text/html,x"]) {
    assert.equal(stageWebUrl(bad), "", `should reject: ${bad}`);
  }
});
