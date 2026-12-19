// 原页由真实总线接待，手机用 Web Crypto 独立解帧。只模拟页面提交的结构与寄件裁决，不读日常对话。
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { snapshot, patch } from "../../server/remote/view.js";
import { station } from "./remote-peer.mjs";

function page(...nodes) {
  return {
    width: 860,
    theme: "light",
    tree: [
      "messages",
      ["user", ["user-bubble", ["ub-text", "你好"]]],
      ["assistant", ["message-meta", ["meta-seal", "言"]], ["assistant-block", ["markdown", ...nodes]]]
    ]
  };
}
function apply(before, delta) {
  assert.equal(delta.t, "view");
  return before.slice(0, delta.start) + delta.insert + before.slice(delta.start + delta.remove);
}
test("正文结构：字没变也须传排版；不接收任意标签、属性、行迹、过深或超大的帧", () => {
  const before = snapshot(page(["p", "同一句"]));
  const after = snapshot(page(["blockquote", ["p", "同一句"]]));
  assert.notEqual(before, after);
  assert.equal(apply(before, patch(2, 1, before, after)), after);
  const long = "一".repeat(50000);
  const a = snapshot(page(["p", long + "🌅"])),
    b = snapshot(page(["p", long + "🌊"]));
  const d = JSON.parse(JSON.stringify(patch(3, 2, a, b)));
  assert.ok(d.insert.length < 10);
  assert.equal(apply(a, d), b);
  let deep = ["span", "字"];
  for (let n = 0; n < 41; n++) deep = ["span", deep];
  for (const node of [
    ["iframe"],
    ["p", { onclick: "" }],
    ["thought"],
    ["trail"],
    ["img"],
    ["br", "隐藏"],
    deep,
    ["p", long.repeat(2)],
    ["span", ...Array(8200).fill("x")]
  ])
    assert.throws(() => snapshot(page(node)));
  assert.throws(() => snapshot({ ...page(), tree: ["messages", ["markdown", "旁注"]] }));
});

async function bridge(t, enable = true) {
  const site = await station();
  const dir = fileURLToPath(new URL("../.tmp/", import.meta.url));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(dir, "remote-")),
    root = path.join(tmp, "A", ".yan");
  fs.mkdirSync(root, { recursive: true });
  const env = {
    ...process.env,
    YAN_PORT: "0",
    YAN_HOME: root,
    YAN_BUILTIN_SKILLS: "",
    YAN_RELAY_PORT: enable ? new URL(site.origin).port : ""
  };
  const child = fork(fileURLToPath(new URL("../helpers/listening-bridge.cjs", import.meta.url)), [], {
    env,
    stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
  const exited = once(child, "exit"),
    controller = new AbortController(),
    signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
  t.after(async () => {
    controller.abort();
    site.close();
    child.kill();
    await exited;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  });
  const [port] = await once(child, "message", { signal });
  function request(url, body, headers = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, path: url, method: body ? "POST" : "GET", headers: { Host: "127.0.0.1:0", ...headers }, signal },
        resolve
      );
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  async function post(url, body, expected = 202, headers) {
    const res = await request(url, body, headers);
    let text = "";
    for await (const chunk of res) text += chunk;
    assert.equal(res.statusCode, expected, text);
    return JSON.parse(text);
  }
  let job = 0;
  async function tab(name) {
    const stream = await request("/api/bus?page=" + name);
    assert.equal(stream.statusCode, 200);
    const lines = createInterface({ input: stream });
    lines.on("error", () => lines.close());
    const iterator = lines[Symbol.asyncIterator]();
    async function read(id, type) {
      for (;;) {
        const { value, done } = await iterator.next();
        assert.ok(!done, "事件流提早结束");
        if (!value.startsWith("data: ")) continue;
        const e = JSON.parse(value.slice(6));
        assert.equal(e.id, id, "不应多投、跨页投或丢失次序");
        assert.equal(e.t, type);
        return e;
      }
    }
    // 短请求的回执和长作业的事件可以交错。调用方只在已读完前一批事件后发短请求。
    async function call(action, data = {}, status = 200) {
      const id = String(++job);
      await post("/api/bus/send", {
        page: name,
        id,
        path: "/api/remote/" + action,
        body: JSON.stringify({ root, conversation: "river", ...data })
      });
      assert.equal((await read(id, "head")).status, status);
      const next = async () => JSON.parse((await read(id, "data")).text);
      if (action === "open" && status === 200) return { next, id };
      const answer = await next();
      await read(id, "end");
      return answer;
    }
    return { call, read, stream, name };
  }
  return { site, tab, root, tmp, post };
}

test("原页总线：默认不开站，页面不能自选站址", async t => {
  const { tab, root, post } = await bridge(t, false);
  const a = await tab("desktop01");
  assert.match((await a.call("open", { origin: "http://127.0.0.1:1" }, 400)).error, /尚未启用/);
  await post("/api/remote/open", { root, conversation: "river" }, 400);
  await post("/api/bus/send", {}, 403, { Origin: "https://example.org" });
  await a.call("open", { root: {} }, 400);
  await a.call("open", { root: root + "-old" }, 400);
});

test("真实桥接：正文树合帧，丢线只向同一原页查账，换根撤销", async t => {
  const { site, tab, tmp, post, root } = await bridge(t);
  await post("/api/remote/open", { root, conversation: "river" }, 400);
  const a = await tab("desktop01"),
    b = await tab("desktop02");
  await a.call("open", { root: true }, 400);
  await a.call("open", { root: root + "-old" }, 400);
  const { next } = await a.call("open");
  const { session, ...invite } = await next();
  assert.equal(invite.t, "invite");
  assert.equal(invite.origin, site.origin);
  assert.equal((await next()).state, "waiting");
  await a.call("close", { session, root: 1 }, 400);
  await b.call("open", {}, 400);
  await b.call("close", { session }, 400);
  await a.call("close", { session, conversation: "another" }, 400);
  await a.call("close", { session: "old" }, 400);
  const publish = (version, view, status) => a.call("view", { session, version, view }, status);
  const first = page(["p", "同一句"]);
  await publish(1, { ...first, root: "不传", draft: "不要传" });
  await publish(1, first, 400);
  const p = await site.join(invite);
  assert.equal((await next()).state, "online");
  const base = await p.read();
  assert.equal(base.base, 0);
  const text = apply("", base);
  assert.deepEqual(JSON.parse(text), first);
  const last = page(["table", ["tbody", ["tr", ["td", "同一句"]]]]);
  await publish(2, page(["p", "过渡帧"]));
  await publish(3, last);
  await p.send({ t: "drawn", n: base.n });
  const delta = await p.read();
  assert.equal(delta.base, base.n);
  assert.deepEqual(JSON.parse(apply(text, delta)), last);
  const id = "a".repeat(64),
    msg = { t: "post", text: "看到了\n🌊", id };
  await p.send({ t: "drawn", n: delta.n });
  await p.send({ t: "close" });
  await p.send({ ...msg, text: "一".repeat(1400) });
  await p.send({ ...msg, conversation: "另一段", path: "/api/work", action: "run" });
  assert.deepEqual(await next(), msg);
  await p.send(msg);
  assert.equal((await p.read()).status, "pending");
  await p.send({ ...msg, text: "换文" });
  assert.equal((await p.read()).status, "conflict");
  const receipt = { session, id, status: "ok" };
  await b.call("receipt", receipt, 400);
  p.drop();
  assert.equal((await next()).state, "offline");
  const q = await site.join(invite);
  assert.equal((await next()).state, "waiting");
  assert.equal((await next()).state, "online");
  assert.equal(q.resumed, true);
  const again = await q.read();
  assert.equal(again.base, 0);
  assert.deepEqual(JSON.parse(apply("", again)), last);
  await q.send({ t: "drawn", n: again.n });
  await a.call("receipt", receipt);
  assert.deepEqual(await q.read(), { t: "ack", id, status: "ok" });
  await q.send({ t: "query", id });
  assert.equal((await q.read()).status, "ok");
  await q.send(msg);
  assert.equal((await q.read()).status, "ok");
  await a.call("receipt", receipt, 400);
  const second = { ...msg, id: "b".repeat(64) };
  await q.send(second);
  assert.deepEqual(await next(), second);
  await q.send({ ...msg, id: "c".repeat(64) });
  assert.equal((await q.read()).status, "busy");
  await a.call("receipt", { session, id: second.id, status: "draft" });
  assert.equal((await q.read()).status, "draft");
  await q.send(second);
  assert.equal((await q.read()).status, "draft");
  const moved = await post("/api/store/move", { parent: path.join(tmp, "B") }, 200);
  assert.equal(moved.moved, true);
  assert.equal((await next()).t, "end");
  assert.equal((await q.read()).t, "stop");
  assert.equal(await q.closed, 4003);
});

test("总线同号换流，旧邀请随原页撤销，新流不能续用", async t => {
  const { site, tab } = await bridge(t);
  const a = await tab("desktop01"),
    { next } = await a.call("open");
  const { session, ...invite } = await next();
  const p = await site.join(invite);
  assert.equal((await next()).state, "waiting");
  assert.equal((await next()).state, "online");
  const replacement = await tab(a.name);
  assert.equal((await p.read()).t, "stop");
  assert.equal(await p.closed, 4003);
  await replacement.call("close", { session }, 400);
});
