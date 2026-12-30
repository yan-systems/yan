// 电脑走生产入口与 Node 内置 WebSocket，手机带同源 Origin。开房、配对和重拨全经 Pages 网关。
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter, on, once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import test from "node:test";
import { connect } from "../server/remote/link.js";
import { bridge } from "../test/unit/remote-bridge.mjs";
import { phone } from "../test/unit/remote-peer.mjs";
import { start } from "./local.mjs";

const Socket = createRequire(import.meta.url)("ws");
const key = () => randomBytes(32).toString("hex");

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

// 开线就接收，避免漏掉与升级回话同一趟抵达的首帧。pair 由站发送，手机只能收到二进制。
async function mobile(ws) {
  const messages = on(ws, "message", { close: ["close"] });
  const closed = new Promise(resolve => ws.once("close", resolve));
  await once(ws, "open");
  assert.equal(ws.protocol, "yan1");
  return {
    pair() {},
    async read() {
      const { done, value } = await messages.next();
      assert.ok(!done, "手机收包前已断线");
      const [data, binary] = value;
      assert.ok(binary);
      return Buffer.from(data);
    },
    send: bytes => ws.send(bytes),
    drop: () => ws.terminate(),
    close: code => ws.close(code),
    closed
  };
}

async function session(t, inspect = false) {
  const mf = start(await freePort(), { inspect });
  const sockets = new Set();
  let desk;
  t.after(async () => {
    desk?.close();
    for (const ws of sockets) ws.terminate();
    await mf.dispose();
  });
  const { origin } = await mf.ready;
  const events = new EventEmitter();
  const stream = on(events, "desk", { signal: t.signal });
  const next = async kind => {
    const { value } = await stream.next();
    assert.equal(value[0], kind);
    return value[1];
  };
  const state = async expected => assert.equal(await next("state"), expected);
  desk = connect({
    origin,
    onReady: invite => events.emit("desk", "ready", invite),
    onState: value => events.emit("desk", "state", value),
    onMessage: q => events.emit("desk", "message", q),
    onEnd: reason => events.emit("desk", "end", reason)
  });
  const invite = await next("ready");
  assert.deepEqual(Object.keys(invite).sort(), ["room", "ticket", "until", "view"]);
  const { room, ticket, view } = invite;
  assert.ok(ticket !== view);
  await state("waiting");
  const seat = key(),
    resume = key();
  function dial(stationTicket = view, from = origin) {
    const ws = new Socket(origin.replace(/^http/, "ws") + "/v/" + room, ["yan1", stationTicket, seat], { origin: from });
    sockets.add(ws);
    ws.once("close", () => sockets.delete(ws));
    return ws;
  }
  const gone = () => assert.rejects(mobile(dial()), /Unexpected server response: 410/);
  async function exchange(line, n) {
    const peer = await phone(line, room, n === 1 ? ticket : undefined, resume);
    assert.equal(peer.resumed, n !== 1);
    await state("online");
    const up = { t: "send", text: `第 ${n} 次试寄` };
    await peer.send(up);
    assert.deepEqual(await next("message"), up);
    const down = { t: "receipt", n };
    assert.equal(desk.send(down), true);
    assert.deepEqual(await peer.read(), down);
    return peer;
  }
  return { mf, origin, invite, desk, dial, exchange, state, next, gone };
}

test("真实转接站：电脑开房、手机同源入席、双向密文、换线续接与撤销", { timeout: 30000 }, async t => {
  const { origin, invite, desk, dial, exchange, state, gone } = await session(t);
  // 邀请口令不能替代站票，同一台电脑上的 localhost 也不算同源。
  await assert.rejects(mobile(dial(invite.ticket)), /Unexpected server response: 403/);
  await assert.rejects(mobile(dial(invite.view, origin.replace("127.0.0.1", "localhost"))), /Unexpected server response: 403/);
  const first = await exchange(await mobile(dial()), 1);
  // 同席新线先到，等电脑自动重拨。旧手机只收 4001，不能带走新线。
  const replacement = await mobile(dial());
  assert.equal(await first.closed, 4001);
  await state("offline");
  assert.equal(desk.send({ t: "offline" }), false);
  await state("waiting");
  const second = await exchange(replacement, 2);
  second.drop();
  await state("offline");
  await state("waiting");
  const last = await exchange(await mobile(dial()), 3);
  desk.close();
  assert.deepEqual(await last.read(), { t: "stop" });
  assert.equal(await last.closed, 4003);
  await gone();
});

test("原页总线到真实站：长帧、续接核账和取消分享", { timeout: 30000 }, async t => {
  const mf = start(await freePort());
  const sockets = new Set();
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    await mf.dispose();
  });
  const { origin } = await mf.ready;
  const { tab, post } = await bridge(t, { origin });
  const page = await tab("original01");
  const { next, id } = await page.call("open");
  const invite = await next();
  assert.equal(invite.t, "invite");
  const { room, session, view, ticket } = invite;
  const seat = key(),
    resume = key();
  function dial() {
    const ws = new Socket(origin.replace(/^http/, "ws") + "/v/" + room, ["yan1", view, seat], { origin });
    sockets.add(ws);
    ws.once("close", () => sockets.delete(ws));
    return mobile(ws);
  }
  assert.equal((await next()).state, "waiting");
  const text = "晚潮".repeat(39000);
  const tree = ["messages", ["assistant", ["assistant-block", ["markdown", ["p", "早潮".repeat(40000)], ["blockquote", ["p", text]]]]]];
  const answer = await page.call("view", { session, version: 1, tail: true, view: { theme: "dark", width: 860, tree } });
  assert.equal(answer.cut, "head");
  const first = await phone(await dial(), room, ticket, resume);
  assert.equal((await next()).state, "online");
  const frame = await first.read();
  assert.equal(frame.base, 0);
  const body = JSON.parse(frame.insert);
  assert.equal(body.cut, "head");
  assert.deepEqual(body.tree, ["messages", ["assistant", ["assistant-block", ["markdown", ["blockquote", ["p", text]]]]]]);
  await first.send({ t: "drawn", n: frame.n });
  const msg = { t: "post", id: key(), text: "落日还有几分？" };
  await first.send(msg);
  assert.deepEqual(await next(), msg);
  // 人还在等回执时同席换线。电脑原页仍只处理这一封来信。
  const fresh = await dial();
  assert.equal(await first.closed, 4001);
  assert.equal((await next()).state, "offline");
  const second = await phone(fresh, room, undefined, resume);
  assert.ok(second.resumed);
  assert.equal((await next()).state, "waiting");
  assert.equal((await next()).state, "online");
  assert.deepEqual(await second.read(), frame);
  await second.send({ t: "drawn", n: frame.n });
  await second.send({ t: "query", id: msg.id });
  assert.equal((await second.read()).status, "pending");
  await page.call("receipt", { session, id: msg.id, status: "ok" });
  assert.deepEqual(await second.read(), { t: "ack", id: msg.id, status: "ok" });
  await second.send(msg);
  assert.equal((await second.read()).status, "ok");
  // 取消长请求而不是直接调接线的 close。既查本机撤权，也查站端换线后的旧票。
  await post("/api/bus/cancel", { page: page.name, id }, 200);
  await page.read(id, "drop");
  assert.deepEqual(await second.read(), { t: "stop" });
  assert.equal(await second.closed, 4003);
  await assert.rejects(dial(), /Unexpected server response: 410/);
  await page.call("close", { session }, 400);
});
