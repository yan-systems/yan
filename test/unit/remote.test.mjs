// 原页由真实总线接待，手机用 Web Crypto 独立解帧。只模拟页面提交的结构与寄件裁决，不读日常对话。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { snapshot, patch, project } from "../../server/remote/view.js";
import { bridge } from "./remote-bridge.mjs";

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

test("原页预裁：只许给完整末段报 head，末块装不下只许交空树，桥接可再缩窗", () => {
  const short = page(["p", "暮色"]),
    blank = { ...short, tree: ["messages"] };
  assert.deepEqual(JSON.parse(project(short, true, "head").text), { ...short, cut: "head" });
  assert.equal(project(page(["p", "新".repeat(100000)]), true, "head").cut, "block");
  assert.equal(project(blank, true, "block").cut, "block");
  for (const args of [
    [short, false, "head"],
    [short, true, "block"],
    [blank, true, "head"],
    [short, true, "other"]
  ])
    assert.throws(() => project(...args));
});

test("原页总线：默认不开站，页面不能自选站址", async t => {
  const { tab, root, post } = await bridge(t, { enable: false });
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

test("末段窗口：保住完整正文块，先验全树，裁掉上文也不放宽白名单", () => {
  const code = ["code-block", ["pre", ["code", '"\\\n🌊'.repeat(1200)]]];
  const table = ["table", ["tbody", ["tr", ["td", "石桥"]]]];
  const old = ["blockquote", ["p", "最早的句子".repeat(20000)]];
  const full = page(old, table, code);
  assert.throws(() => snapshot(full));
  const text = snapshot(full, true);
  assert.ok(Buffer.byteLength(JSON.stringify(text)) <= 250000);
  const out = JSON.parse(text);
  assert.equal(out.cut, "head");
  assert.deepEqual(out.tree, ["messages", ["assistant", ["assistant-block", ["markdown", table, code]]]]);
  assert.equal(snapshot(page(code), true), snapshot(page(code)));
  assert.throws(() => snapshot(page(["trail", "不该读"], old, code), true));
  assert.throws(() => snapshot(page(["p", "字"], ["p", "x".repeat(260000)]), "true"));
  const blank = JSON.parse(snapshot(page(table, old), true));
  assert.deepEqual(blank, { width: 860, theme: "light", tree: ["messages"], cut: "block" });
});

test("末段窗口：节点、转义和单块临界值，流式追加不逐帧挤掉开头", () => {
  const blocks = Array.from({ length: 5000 }, (_, i) => ["p", String(i)]);
  const before = snapshot(page(...blocks), true);
  const out = JSON.parse(before);
  assert.equal(out.cut, "head");
  const kept = out.tree[1][1][1].slice(1);
  assert.ok(kept.length > 3000 && kept.length < 4096);
  assert.deepEqual(kept, blocks.slice(-kept.length));
  const after = snapshot(page(...blocks, ["p", "新段"]), true);
  const change = patch(2, 1, before, after);
  assert.equal(apply(before, change), after);
  assert.ok(change.insert.length < 50);
  const huge = ["p", "旧".repeat(100000)];
  const recent = ["p", "桥".repeat(80000)];
  assert.ok(snapshot(page(huge, recent), true).includes(recent[1]), "末块接近硬上限也不能被留白挤掉");
  const quoted = ["p", '"'.repeat(64000)];
  assert.equal(JSON.parse(snapshot(page(quoted), true)).cut, "block");
});

test("真实桥接：限幅后换线仍取最新完整块；超大末块清旧帧并暂停收信", async t => {
  const { site, tab } = await bridge(t);
  const a = await tab("longpage1");
  const { next } = await a.call("open");
  const { session, ...invite } = await next();
  assert.equal((await next()).state, "waiting");
  const publish = (version, view, status) => a.call("view", { session, version, view, tail: true }, status);
  const old = ["p", "长对话".repeat(60000)];
  const last = ["blockquote", ["p", "傍晚"]];
  assert.equal((await publish(1, page(old, last))).cut, "head");
  const p = await site.join(invite);
  assert.equal((await next()).state, "online");
  const first = await p.read();
  const text = apply("", first);
  assert.equal(text, snapshot(page(old, last), true));
  assert.ok(text.includes("傍晚") && !text.includes("长对话"));
  await p.send({ t: "drawn", n: first.n });
  await publish(2, page(["iframe"], old, last), 400);
  assert.equal((await publish(2, page(last, old))).cut, "block");
  const blank = await p.read();
  assert.deepEqual(JSON.parse(apply(text, blank)).tree, ["messages"]);
  const msg = { t: "post", id: "1".repeat(64), text: "一封信" };
  await p.send(msg);
  assert.equal((await p.read()).status, "busy");
  await p.send({ t: "drawn", n: blank.n });
  await p.send(msg);
  assert.equal((await p.read()).status, "busy");
  assert.deepEqual(await publish(3, page(last)), { ok: true });
  const restored = await p.read();
  assert.deepEqual(JSON.parse(apply(apply(text, blank), restored)), page(last));
  // 清屏后恢复的那一帧尚未画好，不能沿用清屏前的确认。
  await p.send(msg);
  assert.equal((await p.read()).status, "busy");
  await p.send({ t: "drawn", n: restored.n });
  await p.send(msg);
  assert.deepEqual(await next(), msg);
  await a.call("receipt", { session, id: msg.id, status: "draft" });
  assert.equal((await p.read()).status, "draft");
  p.drop();
  assert.equal((await next()).state, "offline");
  const fresh = page(old, ["h2", "下文"]);
  await publish(4, fresh);
  const q = await site.join(invite);
  assert.equal((await next()).state, "waiting");
  assert.equal((await next()).state, "online");
  const full = await q.read();
  assert.equal(full.base, 0);
  assert.equal(apply("", full), snapshot(fresh, true));
  await q.send({ t: "drawn", n: full.n });
  const again = { ...msg, id: "2".repeat(64) };
  await q.send(again);
  assert.deepEqual(await next(), again);
  await a.call("receipt", { session, id: again.id, status: "ok" });
  assert.equal((await q.read()).status, "ok");
});
