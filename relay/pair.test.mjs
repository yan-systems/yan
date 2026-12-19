// 电脑走生产入口与 Node 内置 WebSocket，手机带同源 Origin。开房、配对和重拨全经 Pages 网关。
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter, on, once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import test from "node:test";
import { connect } from "../server/remote/link.js";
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
