import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { connect } from "../../server/remote/link.js";
import { station } from "./remote-peer.mjs";

// 按回调次序取件，不在回调里断言（接线会把回调异常收为一次结束）。
async function setup(t, inject) {
  const s = await station();
  const events = new EventEmitter(),
    pending = [];
  const put = item => {
    pending.push(item);
    events.emit("data");
  };
  async function next() {
    if (!pending.length) await once(events, "data", { signal: AbortSignal.timeout(5000) });
    return pending.shift();
  }
  const line = connect({ origin: s.origin, onReady: put, onState: put, onMessage: put, onEnd: put }, inject);
  t.after(() => {
    line.close();
    s.close();
  });
  assert.equal(line.send({}), false);
  const invite = await next();
  assert.deepEqual(Object.keys(invite).sort(), ["room", "ticket", "until", "view"]);
  assert.match(invite.ticket, /^[a-f0-9]{64}$/);
  assert.notEqual(invite.ticket, invite.view);
  assert.equal(await next(), "waiting");
  assert.equal(line.send({}), false);
  return { s, line, invite, next, pending };
}

test("yan1：Web Crypto 手机收发、同席重拨、只发一次邀请，撤销先告知再关线", { timeout: 15000 }, async t => {
  const { s, line, invite, next, pending } = await setup(t);
  const p = await s.join(invite);
  assert.equal(p.resumed, false);
  assert.equal(await next(), "online");
  await p.send({ t: "ping", check: "甲" });
  await p.send({ t: "post", text: "一行\n二行" });
  assert.deepEqual(await next(), { t: "ping", check: "甲" });
  assert.deepEqual(await next(), { t: "post", text: "一行\n二行" });
  assert.equal(line.send({ t: "答", n: 1 }), true);
  assert.deepEqual(await p.read(), { t: "答", n: 1 });
  p.drop();
  assert.equal(await next(), "offline");
  assert.equal(line.send({}), false);
  assert.equal(await next(), "waiting");
  const again = await s.join(invite);
  assert.equal(again.resumed, true);
  assert.equal(await next(), "online");
  await again.send({ t: "query" });
  assert.deepEqual(await next(), { t: "query" });
  line.close();
  line.close();
  assert.equal(line.send({}), false);
  assert.deepEqual(await again.read(), { t: "stop" });
  assert.equal(await again.closed, 4003);
  assert.deepEqual(pending, []);
});

test("yan1：错票读不到证明，不上线，也不接受明文 join", async t => {
  const { s, line, invite, pending } = await setup(t);
  await assert.rejects(s.join({ ...invite, ticket: "0".repeat(64) }), { name: "OperationError" });
  assert.deepEqual(pending, []);
  assert.equal(line.send({}), false);
  line.close();
  const other = await setup(t);
  const ws = await other.s.next(other.invite.room);
  ws.send(Buffer.from(JSON.stringify({ t: "join", key: "1".repeat(64) })));
  assert.equal(await other.next(), "offline");
});

test("yan1：证明发出不算上线，首接须合法口令，续接只认原口令", async t => {
  const { s, line, invite, next } = await setup(t);
  await s.join(invite, { joinKey: "不合" });
  assert.equal(await next(), "offline");
  assert.equal(await next(), "waiting");
  const p = await s.join(invite);
  assert.equal(p.resumed, false);
  assert.equal(await next(), "online");
  p.drop();
  assert.equal(await next(), "offline");
  assert.equal(await next(), "waiting");
  const other = await s.join(invite, { joinKey: "0".repeat(64) });
  assert.equal(other.resumed, true);
  assert.equal(await next(), "offline");
  assert.equal(line.send({}), false);
});

test("yan1：按密文字节数限帧，背压或不可序列化不占序号，超长上行不交给业务", async t => {
  let blocked = true;
  class Socket extends WebSocket {
    get bufferedAmount() {
      return blocked ? 524288 : super.bufferedAmount;
    }
  }
  const { s, line, invite, next } = await setup(t, { WebSocket: Socket });
  const p = await s.join(invite);
  assert.equal(await next(), "online");
  assert.equal(line.send({ t: "阻塞" }), false);
  blocked = false;
  for (const bad of [null, [], 1, { n: 1n }, { toJSON: () => [] }]) assert.equal(line.send(bad), false);
  // {"x":""} 占 8 字节，认证标签占 16 字节。
  const x = "字".repeat(87373) + "a";
  assert.equal(line.send({ x: x + "a" }), false);
  assert.equal(line.send({ x }), true);
  assert.deepEqual(await p.read(), { x });
  const y = "字".repeat(1658) + "ab";
  await p.send({ x: y });
  assert.deepEqual(await next(), { x: y });
  await p.send({ x: y + "a" });
  assert.equal(await next(), "offline");
});

test("yan1：通过认证的数组也不是业务对象", async t => {
  const { s, invite, next } = await setup(t);
  const p = await s.join(invite);
  assert.equal(await next(), "online");
  await p.send([]);
  assert.equal(await next(), "offline");
});

const origin = "https://station.invalid";
const room = () => ({ room: "a".repeat(32), desk: "b".repeat(64), view: "c".repeat(64), until: Date.now() + 1800000 });
const created = value => Response.json(value, { status: 201 });

test("建房：异步空 POST、不跟跳转，拒绝错票、错期限、超长和异常回话，不透传站点错误", async () => {
  for (const [source, reason = "room"] of [
    [() => Response.json(room())],
    [() => Response.redirect(origin)],
    [() => created({ ...room(), room: "A".repeat(32) })],
    [() => created({ ...room(), desk: "b".repeat(63) })],
    [() => created({ ...room(), view: "b".repeat(64) })],
    [() => created({ ...room(), view: null })],
    [() => created({ ...room(), until: "1" })],
    [() => created({ ...room(), until: Date.now() + 3600000 })],
    [() => created({ ...room(), until: Date.now() - 1 }), "expired"],
    [() => created({ ...room(), padding: "x".repeat(4096) })],
    [
      () => {
        throw Error("站点内部错误");
      }
    ]
  ]) {
    const ends = [],
      calls = [];
    const line = connect(
      { origin, onEnd: r => ends.push(r) },
      {
        fetch(...args) {
          calls.push(args);
          return source();
        },
        WebSocket: class {
          constructor() {
            throw Error("不应拨号");
          }
        }
      }
    );
    assert.equal(calls.length, 0);
    await tick();
    assert.deepEqual(ends, [reason]);
    assert.equal(calls.length, 1);
    const [[url, options]] = calls;
    assert.equal(url, origin + "/rooms");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
    line.close();
  }
});

// 只推进被测接线的定时器，不影响 Node 的请求栈和别的用例。
async function fixture(t, fetch = () => created(room())) {
  const timers = new Map(),
    sockets = [],
    seen = [];
  class Socket {
    protocol = "yan1";
    constructor() {
      sockets.push(this);
    }
    send() {}
    close(code) {
      this.code = code;
    }
  }
  const note = item => seen.push(item);
  const line = connect(
    { origin, onReady: () => note("ready"), onEnd: note, onState: note, onMessage: note },
    {
      fetch,
      WebSocket: Socket,
      later(fn, ms) {
        timers.set(fn, ms);
        return fn;
      },
      cancel: fn => timers.delete(fn)
    }
  );
  t.after(line.close);
  await tick();
  function fire() {
    const [fn, ms] = [...timers].sort((a, b) => a[1] - b[1])[0];
    timers.delete(fn);
    fn();
    return ms;
  }
  return { line, seen, sockets, timers, fire };
}

test("主动关闭：同步撤销不建房，发邀请时撤销不再报状态", async t => {
  let calls = 0;
  const pending = connect({ origin, onEnd: () => calls++ }, { fetch: () => calls++ });
  pending.close();
  await tick();
  assert.equal(calls, 0);
  const s = await station();
  t.after(() => s.close());
  const seen = [];
  const ready = new EventEmitter();
  const line = connect({
    origin: s.origin,
    onReady({ room }) {
      line.close();
      ready.emit("room", room);
    },
    onState: state => seen.push(state),
    onEnd: reason => seen.push(reason)
  });
  t.after(line.close);
  const [id] = await once(ready, "room", { signal: AbortSignal.timeout(5000) });
  const ws = await s.next(id);
  assert.equal(await ws.closed, 4003);
  assert.deepEqual(seen, []);
});

test("建房卡住：超时或主动关线中止请求，迟到的房票不能触发拨号", async t => {
  for (const timeout of [true, false]) {
    let signal, resolve;
    const f = await fixture(t, (_, opts) => {
      signal = opts.signal;
      return new Promise(done => {
        resolve = done;
      });
    });
    if (timeout) assert.equal(f.fire(), 10000);
    f.line.close();
    assert.equal(signal.aborted, true);
    resolve(created(room()));
    await tick();
    assert.equal(f.sockets.length, 0);
    assert.equal(f.timers.size, 0);
    assert.deepEqual(f.seen, timeout ? ["timeout"] : []);
  }
});

test("拨号与配对各自超时，旧线不能复活，关线取消等待中的重拨", async t => {
  const f = await fixture(t);
  const [old] = f.sockets;
  assert.equal(f.fire(), 10000);
  assert.equal(f.fire(), 350);
  old.onopen();
  old.onclose({ code: 4003 });
  assert.deepEqual(f.seen, []);
  const ws = f.sockets[1];
  ws.onopen();
  assert.equal(f.timers.size, 1);
  ws.onmessage({ data: "pair" });
  assert.equal(f.fire(), 5000);
  assert.deepEqual(f.seen, ["ready", "waiting", "offline"]);
  f.line.close();
  ws.onerror();
  assert.equal(f.timers.size, 0);
});

test("连续断线有退避上限和总次数，错误、关闭重复到达只结一次", async t => {
  const f = await fixture(t);
  for (let i = 0; i < 40; i++) {
    const ws = f.sockets[i];
    ws.onerror();
    ws.onclose({ code: 1006 });
    if (i < 39) assert.equal(f.fire(), Math.min(30000, 350 * 2 ** i));
  }
  assert.deepEqual(f.seen, ["retries"]);
  assert.equal(f.timers.size, 0);
});

test("到期和站点终止不重拨，只回固定英文理由", async t => {
  for (const [code, reason] of [
    [0, "expired"],
    [4001, "replaced"],
    [4002, "protocol"],
    [4003, "ended"]
  ]) {
    const f = await fixture(t);
    const [ws] = f.sockets;
    ws.onopen();
    if (code) ws.onclose({ code, reason: "站内消息" });
    else f.fire();
    ws.onerror();
    f.line.close();
    assert.deepEqual(f.seen, ["ready", "waiting", reason]);
    assert.equal(f.timers.size, 0);
  }
});
