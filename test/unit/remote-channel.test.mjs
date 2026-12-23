import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { setTimeout as later, clearTimeout as cancel } from "node:timers";
import { connect } from "../../server/remote/link.js";
import { connectReader } from "../../relay/reader/channel.mjs";
import { readerSession } from "../../relay/reader/session.mjs";
import { newLocks } from "./harness.mjs";

const origin = "https://station.invalid";
const room = "a".repeat(32),
  view = "b".repeat(64),
  ticket = "c".repeat(64);
const invite = () => ({ origin, room, view, ticket, until: Date.now() + 1800000 });

// 只替换本测试进程的浏览器环境。时钟不影响 Web Crypto；等事件用真实超时，断言不放在回调里。
function browser(t, site = origin) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const sockets = [],
    seen = [];
  let waiting;
  function put(value) {
    if (!waiting) return seen.push(value);
    waiting(value);
    waiting = undefined;
  }
  async function next() {
    if (seen.length) return seen.shift();
    const { promise, resolve, reject } = Promise.withResolvers();
    waiting = resolve;
    const timer = later(() => reject(Error("未等到接线回报")), 5000);
    try {
      return await promise;
    } finally {
      waiting = undefined;
      cancel(timer);
    }
  }
  class Socket {
    protocol = "yan1";
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.onopen();
    }
    send(bytes) {
      const data = new Uint8Array(bytes).buffer;
      this.sent.push(data);
      if (this.peer) queueMicrotask(() => this.peer.onmessage({ data }));
    }
    close(code) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.code = code;
      if (this.peer) this.peer.onclose({ code: 4000 });
    }
  }
  const { WebSocket, location } = globalThis;
  globalThis.WebSocket = Socket;
  globalThis.location = { origin: site };
  t.after(() => {
    globalThis.WebSocket = WebSocket;
    if (location === undefined) delete globalThis.location;
    else globalThis.location = location;
  });
  const callbacks = { onOpen: () => put("open"), onOffline: () => put("offline"), onMessage: put, onEnd: put };
  return { sockets, seen, next, put, callbacks, Socket };
}

// 站只转发原始字节，双方的握手、续接、收发和定时器都跑生产代码。手动配对便于停在任一阶段。
async function setup(t, options = {}) {
  const f = browser(t);
  const { sockets, next, put } = f;
  const desk = connect(
    { origin, onReady: put, onMessage: put, onState: s => put("desk:" + s), onEnd: put },
    { fetch: () => Response.json({ ...invite(), desk: "d".repeat(64) }, { status: 201 }), WebSocket: f.Socket }
  );
  t.after(desk.close);
  await tick();
  sockets[0].open();
  const pass = { origin, ...(await next()), ...options.invite };
  assert.equal(await next(), "desk:waiting");
  const reader = connectReader(pass, { ...f.callbacks, ...options.callbacks });
  t.after(reader.close);
  assert.equal(reader.send({}), false);
  await tick();
  async function pair({ loseJoin = false } = {}) {
    const h = sockets.findLast(s => s.url.includes("/h/"));
    const v = sockets.findLast(s => s.url.includes("/v/"));
    if (!h.readyState) {
      h.open();
      assert.equal(await next(), "desk:waiting");
    }
    v.open();
    h.peer = v;
    v.peer = h;
    if (loseJoin) {
      const send = v.send.bind(v);
      v.send = bytes => {
        if (!v.sent.length) send(bytes);
      };
    }
    h.onmessage({ data: "pair" });
    return { h, v };
  }
  async function online(mode = 0) {
    const { h, v } = await pair();
    assert.equal(new Uint8Array(h.sent[0])[0], mode);
    assert.equal(await next(), "open");
    assert.equal(await next(), "desk:online");
    return v;
  }
  return { ...f, desk, reader, pass, pair, online };
}

test("看台：原生 Web Crypto 接生产电脑，两向按序；主动换线沿用席位，不重寄", async t => {
  const { desk, reader, pass, online, next, seen } = await setup(t);
  const old = await online();
  assert.equal(old.url, `wss://station.invalid/v/${room}`);
  assert.equal(old.binaryType, "arraybuffer");
  assert.deepEqual(old.protocols.slice(0, 2), ["yan1", view]);
  assert.match(old.protocols[2], /^[a-f0-9]{64}$/);
  assert.ok(!old.protocols.includes(pass.ticket));
  const frame = { t: "view", n: 1, insert: "字".repeat(80000) };
  const ack = { t: "ack", status: "pending" };
  assert.ok(desk.send(frame) && desk.send(ack));
  assert.deepEqual(await next(), frame);
  assert.deepEqual(await next(), ack);
  const post = { t: "post", text: "一行\n二行" };
  assert.ok(reader.send({ t: "drawn", n: 1 }) && reader.send(post));
  post.text = "改了";
  assert.deepEqual(await next(), { t: "drawn", n: 1 });
  assert.deepEqual(await next(), { t: "post", text: "一行\n二行" });
  reader.reconnect();
  reader.reconnect();
  assert.equal(reader.send(post), false);
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "offline");
  t.mock.timers.tick(350);
  const fresh = await online(1);
  assert.deepEqual(fresh.protocols, old.protocols);
  assert.notDeepEqual(fresh.sent[0], old.sent[0]);
  old.onclose({ code: 4003 });
  old.onerror();
  assert.equal(reader.send({ t: "query" }), true);
  assert.deepEqual(await next(), { t: "query" });
  assert.deepEqual(seen, []);
});

// 复制签带走一份独立的存储和历史，锁仍同源共享。
function tab(locks, from) {
  const data = new Map(from?.data);
  return {
    data,
    navigator: { locks: locks.forPage(data) },
    history: {
      state: { ...from?.history.state },
      replaceState(state) {
        this.state = state;
      }
    },
    sessionStorage: {
      getItem: k => data.get(k) ?? null,
      setItem: (k, v) => data.set(k, v),
      removeItem: k => data.delete(k)
    }
  };
}

test("看台：复制签不能挤掉原签，等锁时唤醒也不能先拨；原签退出后凭原席续接", async t => {
  const locks = newLocks(),
    win = tab(locks),
    session = readerSession(win, false);
  const { online, pass, next, sockets, reader, callbacks } = await setup(t, { callbacks: { session } });
  const old = await online();
  assert.equal(win.data.size, 1);
  assert.ok(!JSON.stringify([...win.data]).includes(pass.ticket));
  assert.ok(!JSON.stringify(win.history.state).includes(pass.view));
  const copy = tab(locks, win);
  const other = readerSession(copy, true);
  const second = connectReader(undefined, { ...callbacks, session: other });
  await Promise.resolve();
  second.wake();
  assert.equal(await next(), "replaced");
  assert.equal(sockets.length, 2);
  other.close(false);
  assert.equal(copy.data.size, 0);
  reader.close();
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "closed");
  session.close(true);
  locks.end(win.data);
  const back = readerSession(win, true);
  const fresh = connectReader(undefined, { ...callbacks, session: back });
  t.after(fresh.close);
  await tick();
  t.mock.timers.tick(350);
  const v = await online(1);
  assert.deepEqual(v.protocols, old.protocols);
  assert.notDeepEqual(v.sent[0], old.sent[0]);
  back.close(false);
  assert.equal(win.data.size, 0);
});

test("看台：缺历史、跨源、坏票和到期不复拨；只有新邀请可在存储失效时退回内存", async t => {
  const locks = newLocks(),
    win = tab(locks),
    session = readerSession(win, false);
  const { online, sockets, callbacks, next, pass } = await setup(t, { callbacks: { session } });
  await online();
  for (const [change, reason] of [
    [null, "invite"],
    [{ origin: "https://else.invalid" }, "invite"],
    [{ seat: null }, "invite"],
    [{ resume: "短" }, "invite"],
    [{ pending: 1 }, "invite"],
    [{ until: Date.now() }, "expired"]
  ]) {
    const copy = tab(locks, win);
    if (!change) copy.history.state = null;
    else for (const [k, raw] of copy.data) copy.data.set(k, JSON.stringify({ ...JSON.parse(raw), ...change }));
    const other = readerSession(copy, true);
    connectReader(undefined, { ...callbacks, session: other });
    assert.equal(await next(), reason);
    other.close(false);
    assert.equal(copy.data.size, 0);
  }
  assert.equal(sockets.length, 2);
  win.sessionStorage.setItem = () => {
    throw Error();
  };
  session.track(ticket);
  assert.equal(win.data.size, 0);
  const blocked = {
    get sessionStorage() {
      throw Error();
    }
  };
  connectReader(undefined, { ...callbacks, session: readerSession(blocked, true) });
  assert.equal(await next(), "invite");
  const fresh = connectReader(pass, { ...callbacks, session: readerSession(blocked, false) });
  t.after(fresh.close);
  await tick();
  assert.equal(sockets.length, 3);
});

test("看台：首接 join 未送达，仍能按电脑的首接模式重来", async t => {
  const { pair, online, reader, next } = await setup(t);
  const { v } = await pair({ loseJoin: true });
  assert.equal(await next(), "open");
  v.onclose({ code: 1006 });
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "offline");
  reader.wake();
  t.mock.timers.tick(350);
  await online(0);
});

test("看台：唤醒合并探活，只有本次 pong 解铃，超时自动续接；stop 不交业务", async t => {
  const { reader, desk, next, online } = await setup(t);
  await online();
  reader.wake();
  reader.wake();
  const ping = await next();
  assert.equal(ping.t, "ping");
  assert.match(ping.check, /^[a-f0-9]{64}$/);
  desk.send({ t: "pong", check: ping.check });
  desk.send({ t: "view" });
  assert.deepEqual(await next(), { t: "view" });
  t.mock.timers.tick(6000);
  reader.wake();
  const again = await next();
  assert.equal(again.t, "ping");
  assert.notEqual(again.check, ping.check);
  desk.send({ t: "pong", check: ping.check });
  desk.send({ t: "ping", check: ticket });
  assert.deepEqual(await next(), { t: "pong", check: ticket });
  t.mock.timers.tick(5000);
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "offline");
  t.mock.timers.tick(350);
  await online(1);
  desk.send({ t: "stop" });
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "ended");
  assert.equal(reader.send({}), false);
});

test("看台：拒收时不耗序号，按 UTF-8 加标签、待封包和套接字积压限流", async t => {
  const { reader, next, online } = await setup(t);
  const v = await online();
  for (const bad of [null, 1, [], { x: 1n }, { toJSON: () => [] }]) assert.equal(reader.send(bad), false);
  const x = "字".repeat(1658) + "ab";
  assert.equal(reader.send({ x: x + "a" }), false);
  v.bufferedAmount = 5001;
  assert.equal(reader.send({ x }), false);
  v.bufferedAmount = 0;
  assert.ok(reader.send({ x }) && reader.send({ x }));
  assert.equal(reader.send({}), false);
  assert.deepEqual(await next(), { x });
  assert.deepEqual(await next(), { x });
  assert.equal(v.sent.at(-1).byteLength, 5000);
});

test("看台：旧线封包、解包在重接后才完成，不写出、不通知，也不动新线", async t => {
  const { online, reader, desk, next } = await setup(t);
  const old = await online();
  const gate = Promise.withResolvers();
  const pending = ["encrypt", "decrypt"].map(method => {
    const sub = crypto.subtle;
    const run = sub[method].bind(sub);
    const started = Promise.withResolvers();
    t.mock.method(
      sub,
      method,
      async (...args) => {
        const result = await run(...args);
        started.resolve();
        await gate.promise;
        return result;
      },
      { times: 1 }
    );
    return started.promise;
  });
  reader.send({ t: "post" });
  desk.send({ t: "stop" });
  await Promise.all(pending);
  reader.reconnect();
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "offline");
  t.mock.timers.tick(350);
  await online(1);
  gate.resolve();
  await tick();
  assert.equal(old.sent.length, 2);
  assert.ok(desk.send({ t: "view" }));
  assert.deepEqual(await next(), { t: "view" });
});

test("看台：收帧回调内请求换线会作废后续回包，新线一开即可查账", async t => {
  const { reader, desk, put, next, online, seen } = await setup(t, {
    callbacks: {
      onOpen() {
        put("open");
        reader.send({ t: "query" });
      },
      onMessage(q) {
        put(q);
        reader.reconnect();
      }
    }
  });
  await online();
  assert.deepEqual(await next(), { t: "query" });
  desk.send({ t: "view", base: 9 });
  desk.send({ t: "ack" });
  assert.deepEqual(await next(), { t: "view", base: 9 });
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "offline");
  t.mock.timers.tick(350);
  await online(1);
  assert.deepEqual(await next(), { t: "query" });
  assert.deepEqual(seen, []);
});

test("看台：封包后写线失败，余包不走旧线，也不挪到下一拨", async t => {
  const { reader, next, online } = await setup(t);
  const old = await online();
  old.send = () => {
    throw Error("写线失败");
  };
  assert.ok(reader.send({ t: "post" }) && reader.send({ t: "drawn" }));
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "offline");
  t.mock.timers.tick(350);
  await online(1);
  assert.ok(reader.send({ t: "query" }));
  assert.deepEqual(await next(), { t: "query" });
});

test("看台：首接口令不符，绝不发 join 或上线", async t => {
  const { pair, next } = await setup(t, { invite: { ticket } });
  const { v } = await pair();
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "protocol");
  assert.equal(v.sent.length, 1);
  assert.equal(v.sent[0].byteLength, 65);
});

test("看台：回调抛错只结束一回，站端和业务异常原文不外传", async t => {
  const fail = () => {
    throw Error("私有内容");
  };
  const { online, desk, reader, put, next, seen } = await setup(t, {
    callbacks: {
      onMessage: fail,
      onEnd: reason => {
        put(reason);
        fail();
      }
    }
  });
  const v = await online();
  desk.send({ t: "ack" });
  assert.equal(await next(), "desk:offline");
  assert.equal(await next(), "callback");
  assert.equal(v.code, 4000);
  reader.close();
  assert.deepEqual(seen, []);
});

test("看台：错源、非回环明文、坏邀请和到期均不拨号；本机可用 HTTP", async t => {
  const { sockets, seen, callbacks } = browser(t);
  for (const bad of [
    { origin: "https://other.invalid" },
    { origin: origin + "/" },
    { room: room.toUpperCase() },
    { ticket: view },
    { ticket: "短" },
    { view: [] },
    { until: Date.now() + 1800001 },
    { until: "1" }
  ])
    connectReader({ ...invite(), ...bad }, callbacks);
  const plain = "http://station.invalid";
  await tick();
  location.origin = plain;
  connectReader({ ...invite(), origin: plain }, callbacks);
  await tick();
  assert.deepEqual(seen.splice(0), Array(9).fill("invite"));
  location.origin = "http://127.0.0.1:18701";
  const pass = { ...invite(), origin: location.origin };
  connectReader({ ...pass, until: Date.now() }, callbacks);
  const cancelled = connectReader(pass, callbacks);
  cancelled.close();
  await tick();
  assert.deepEqual(seen.splice(0), ["closed", "expired"]);
  assert.equal(sockets.length, 0);
  const reader = connectReader(pass, callbacks);
  await tick();
  assert.equal(sockets[0].url, `ws://127.0.0.1:18701/v/${room}`);
  t.mock.timers.setTime(pass.until);
  reader.wake();
  reader.close();
  assert.deepEqual(seen, ["expired"]);
});

test("看台：关闭握手中唤醒不抢先换线，收到终止码不再重拨", async t => {
  const { sockets, reader, online, seen } = await setup(t);
  const v = await online();
  v.readyState = 2;
  reader.wake();
  reader.wake();
  assert.deepEqual(seen, []);
  v.readyState = 3;
  v.onclose({ code: 4003 });
  reader.wake();
  t.mock.timers.tick(10000);
  assert.deepEqual(seen, ["ended"]);
  assert.equal(sockets.length, 2);
});

test("看台：关闭事件迟迟未到，重复唤醒不延长换线时限", async t => {
  const { sockets, callbacks, seen } = browser(t);
  const reader = connectReader(invite(), callbacks);
  t.after(reader.close);
  await tick();
  sockets[0].readyState = 2;
  reader.wake();
  t.mock.timers.tick(4900);
  reader.wake();
  assert.deepEqual(seen, []);
  t.mock.timers.tick(100);
  assert.deepEqual(seen, ["offline"]);
  t.mock.timers.tick(350);
  assert.equal(sockets.length, 2);
});

test("看台：站端终止码、错误子协议、明文或过大包均终止，不重拨", async t => {
  const { sockets, callbacks, seen } = browser(t);
  for (const [action, reason] of [
    [s => s.onclose({ code: 4001 }), "replaced"],
    [s => s.onclose({ code: 4002 }), "protocol"],
    [s => s.onclose({ code: 4003, reason: "站内原因" }), "ended"],
    [
      s => {
        s.protocol = "";
        s.open();
      },
      "protocol"
    ],
    [s => s.onmessage({ data: "pair" }), "protocol"],
    [s => s.onmessage({ data: new ArrayBuffer(262145) }), "protocol"]
  ]) {
    const reader = connectReader(invite(), callbacks);
    await tick();
    const s = sockets.at(-1);
    action(s);
    s.onerror();
    reader.wake();
    reader.close();
    assert.deepEqual(seen.splice(0), [reason]);
  }
  t.mock.timers.tick(1800000);
  assert.equal(sockets.length, 6);
});

test("看台：拨号、等首包均有时限，重复断线有退避和总拨数上限", async t => {
  const { sockets, callbacks, seen } = browser(t);
  const reader = connectReader(invite(), callbacks);
  await tick();
  for (let i = 0; i < 40; i++) {
    const s = sockets[i];
    if (i === 1) s.open();
    if (i < 2) t.mock.timers.tick(10000);
    else s.onerror();
    assert.equal(s.code, 4000);
    s.onclose({ code: 1006 });
    const delay = Math.min(30000, 350 * 2 ** i);
    t.mock.timers.tick(delay - 1);
    assert.equal(sockets.length, i + 1);
    t.mock.timers.tick(1);
  }
  reader.wake();
  assert.equal(sockets.length, 40);
  assert.deepEqual(seen, ["offline", "retries"]);
});
