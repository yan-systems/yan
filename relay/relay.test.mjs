// 只有测试用 Miniflare 的检查接口；不用真实站址，不把握手内容放进断言输出。
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { start } from "./local.mjs";

// 复用 Miniflare 所带的 ws 模拟有 Origin 的手机，以及指定关闭回帧的对端。
const require = createRequire(import.meta.url);
const Client = createRequire(require.resolve("miniflare"))("ws");

const port = Number(process.env.RELAY_TEST_PORT || 18794);
const site = `http://127.0.0.1:${port}`;
const seat = () => randomBytes(32).toString("hex");
const hash = ticket => createHash("sha256").update(ticket).digest("hex");
const station = { name: "station" };
let mf, db;
before(async () => {
  mf = start(port, { inspect: true });
  await mf.ready;
  db = await mf.unsafeGetDurableObjectStorage("relay", "Station", station);
});
after(() => mf?.dispose());

async function create() {
  const before = Date.now();
  const res = await fetch(site + "/rooms", { method: "POST" });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const room = await res.json();
  assert.deepEqual(Object.keys(room).sort(), ["desk", "room", "until", "view"]);
  assert.ok(/^[0-9a-f]{32}$/.test(room.room));
  assert.ok([room.desk, room.view].every(ticket => /^[0-9a-f]{64}$/.test(ticket)) && room.desk !== room.view);
  assert.ok(room.until >= before + 1800000 && room.until <= Date.now() + 1800000);
  return room;
}

function dial(r, side, id = seat(), headers = {}) {
  return mf.dispatchFetch(`${site}/${side}/${r.room}`, {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": `yan1, ${side === "h" ? r.desk : r.view}, ${id}`,
      ...headers
    }
  });
}

// 先挂监听再开对端，既接得住抢先的 pair，也能核准关闭次序。
function listen(ws) {
  const reader = new ReadableStream({
    start(controller) {
      ws.addEventListener("message", e => controller.enqueue(e.data));
      ws.addEventListener("close", e => {
        controller.enqueue(e.code);
        controller.close();
      });
    }
  }).getReader();
  return {
    ws,
    async expect(want) {
      let timer;
      try {
        const failure = new Error(
          `未收到${ws instanceof WebSocket ? "电脑" : "模拟端"}的${typeof want === "number" ? "关闭帧 " + want : want === "pair" ? "配对通知" : "二进制包"}`
        );
        const { value } = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(failure), 5000);
          })
        ]);
        if (value instanceof ArrayBuffer) assert.deepEqual(new Uint8Array(value), want);
        else assert.equal(value, want);
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

async function connect(r, side, id = seat(), native = false) {
  const url = `ws://127.0.0.1:${port}/${side}/${r.room}`;
  const protocols = ["yan1", side === "h" ? r.desk : r.view, id];
  // 本地 workerd 主动关线后，双方已互发关闭帧，但 TCP 可能迟迟不落。只缩短模拟端等 TCP 收尾的时间，仍断言收到的关闭码。
  const ws = native
    ? new WebSocket(url, protocols)
    : new Client(url, protocols, { origin: side === "v" ? site : undefined, closeTimeout: 250 });
  ws.binaryType = "arraybuffer";
  const line = listen(ws);
  await once(ws, "open", { signal: AbortSignal.timeout(5000) });
  assert.ok(ws.protocol === "yan1");
  return line;
}

const desk = (r, id) => connect(r, "h", id, true);
const phone = r => connect(r, "v");

async function pair(r, native = false) {
  const h = await connect(r, "h", seat(), native),
    v = await phone(r);
  await h.expect("pair");
  return { h, v };
}

async function send(from, to, data) {
  from.ws.send(data);
  await to.expect(data);
}

test("入口只认指定来源与空 POST；编造房号不建房", async () => {
  const post = { method: "POST" };
  assert.equal((await mf.dispatchFetch("https://other.invalid/rooms", post)).status, 404);
  for (const [path, options, status] of [
    ["/", {}, 404],
    ["/rooms?x", post, 404],
    ["/rooms", {}, 405],
    ["/rooms", { ...post, body: "x" }, 400],
    ["/rooms", { ...post, headers: { Origin: site } }, 403]
  ]) {
    const res = await fetch(site + path, options);
    await res.arrayBuffer();
    assert.equal(res.status, status);
  }
  for (let i = 0; i < 4; i++) assert.equal((await dial({ room: seat().slice(0, 32), desk: seat() }, "h")).status, 410);
  assert.equal((await mf.listDurableObjectIds("Station", "relay")).length, 1);
  assert.deepEqual(await db.exec("SELECT count(*) AS n FROM rooms"), [{ n: 0 }]);
});

test("无票、错票、错端、串房、错来源、错席位格式均拒绝，不消耗拨数", async () => {
  const r = await create(),
    b = await create();
  assert.ok(r.room !== b.room && r.desk !== b.desk && r.view !== b.view);
  for (const res of [
    await dial(r, "v"),
    await dial(r, "v", seat(), { Origin: "https://other.invalid" }),
    await dial(r, "h", seat(), { Origin: site }),
    await dial(r, "h", "bad"),
    await dial(r, "h", seat(), { "Sec-WebSocket-Protocol": "yan1" }),
    await dial({ ...r, desk: b.desk }, "h"),
    await dial({ ...r, desk: r.view }, "h")
  ])
    assert.equal(res.status, 403);
  const [row] = await db.exec("SELECT * FROM rooms WHERE room=?", r.room);
  assert.deepEqual(Object.keys(row).sort(), ["bytes", "desk", "joins", "packets", "room", "until", "view"]);
  assert.ok(row.desk === hash(r.desk) && row.view === hash(r.view));
  assert.equal(row.joins, 0);
});

test("异室双向独立、休眠唤醒、手机不能撤销、电脑撤销后双票失效", async () => {
  const a = await create(),
    b = await create();
  const first = await pair(a);
  const v = await phone(b),
    h = await desk(b);
  await h.expect("pair");
  await send(first.h, first.v, Uint8Array.of(1));
  await send(v, h, Uint8Array.of(2));
  await mf.unsafeEvictDurableObject("relay", "Station", { ...station, webSockets: "hibernate" });
  await send(first.v, first.h, Uint8Array.of(3));
  first.v.ws.close(4003);
  await first.h.expect(4000);
  const next = await pair(a, true);
  next.h.ws.close(4003);
  await next.v.expect(4003);
  assert.equal((await dial(a, "h")).status, 410);
  assert.equal((await dial(a, "v", seat(), { Origin: site })).status, 410);
  assert.deepEqual(await db.exec("SELECT desk IS NULL AND view IS NULL AS revoked,packets,joins FROM rooms WHERE room=?", a.room), [
    { revoked: 1, packets: 2, joins: 4 }
  ]);
  await send(h, v, Uint8Array.of(4));
  h.ws.close(4003);
  await v.expect(4003);
});

test("同席换线作废旧对，异席不能抢占，旧线回送 4003 不撤新线", async () => {
  const r = await create(),
    id = seat();
  const old = await connect(r, "h", id);
  const v = await phone(r);
  await old.expect("pair");
  assert.equal((await dial(r, "h")).status, 409);
  // 旧电脑被替换，收到关闭时回 4003，不能误撤整房。
  let replied = false;
  const close = old.ws.close.bind(old.ws);
  old.ws.close = () => {
    replied = true;
    close(4003);
  };
  const fresh = await desk(r, id);
  await Promise.all([old.expect(4001), v.expect(4000)]);
  assert.ok(replied);
  const peer = await phone(r);
  await fresh.expect("pair");
  await send(fresh, peer, Uint8Array.of(1));
  fresh.ws.close(4003);
  await peer.expect(4003);
});

test("拒绝文本及超长包，双向共用包数、字节和拨数上限", async () => {
  const r = await create();
  for (const payload of ["text", new Uint8Array(5001)]) {
    const { h, v } = await pair(r);
    v.ws.send(payload);
    await Promise.all([v.expect(4002), h.expect(4000)]);
  }
  // 只在测试库里预支余额，临界两次都走真实握手与转发。
  await db.exec("UPDATE rooms SET joins=78,packets=4095 WHERE room=?", r.room);
  const { h, v } = await pair(r);
  assert.equal((await dial(r, "h")).status, 429);
  await send(v, h, new Uint8Array(5000));
  h.ws.send(Uint8Array.of(1));
  await Promise.all([v.expect(4003), h.expect(4003)]);
  const b = await create();
  await db.exec("UPDATE rooms SET bytes=8388608-262144 WHERE room=?", b.room);
  const p = await pair(b);
  await send(p.h, p.v, new Uint8Array(262144));
  p.v.ws.send(Uint8Array.of(1));
  await Promise.all([p.v.expect(4003), p.h.expect(4003)]);
});

for (const [limit, packets, bytes, side] of [
  ["包数", 4096, 4096, "h"],
  ["字节", 32, 8388607, "v"]
]) {
  test(`${limit}超支后双票失效，不退开房名额，别房原线仍可用`, async () => {
    const r = await create(),
      lines = await pair(r),
      live = await pair(await create());
    // 留足拨数，免得 429 掩盖旧票仍可用；字节还剩一个时，也不能在超支后改发小包。
    await db.exec("UPDATE rooms SET packets=?,bytes=? WHERE room=?", packets, bytes, r.room);
    lines[side].ws.send(Uint8Array.of(1, 2));
    await Promise.all([lines.h.expect(4003), lines.v.expect(4003)]);
    await send(live.h, live.v, Uint8Array.of(3));
    await send(live.v, live.h, Uint8Array.of(4));
    live.h.ws.close(4003);
    await live.v.expect(4003);

    const h = await dial(r, "h"),
      v = await dial(r, "v", seat(), { Origin: site });
    for (const res of [h, v]) {
      res.webSocket?.accept();
      res.webSocket?.close();
    }
    assert.deepEqual([h.status, v.status], [410, 410]);
    assert.deepEqual(
      await db.exec("SELECT desk IS NULL AND view IS NULL AS revoked,until,packets,bytes,joins FROM rooms WHERE room=?", r.room),
      [{ revoked: 1, until: r.until, packets, bytes, joins: 2 }]
    );
  });
}

test("到期拒绝重拨；到点清账只关这一房，不影响仍在期限内的房", async () => {
  const r = await create();
  const { h, v } = await pair(r);
  const good = await create();
  const live = await pair(good);
  // 仅把测试库中这一笔期限拨到过去。下一次开房会重排最近的闹钟，由 workerd 真正触发 alarm。
  await db.exec("UPDATE rooms SET until= ? WHERE room=?", Date.now() - 1, r.room);
  assert.equal((await dial(r, "h")).status, 410);
  await create();
  await Promise.all([h.expect(4003), v.expect(4003)]);
  assert.deepEqual(await db.exec("SELECT count(*) AS n FROM rooms WHERE room=?", r.room), [{ n: 0 }]);
  // 不重拨，验证到期前已在线的另一房仍能原线收发。
  await send(live.h, live.v, Uint8Array.of(1));
  await send(live.v, live.h, Uint8Array.of(2));
  live.h.ws.close(4003);
  await live.v.expect(4003);
  assert.equal((await dial(good, "h")).status, 410);
});

test("并发建房只拿足剩余名额，撤销不归还名额", async () => {
  const [{ n }] = await db.exec("SELECT count(*) AS n FROM rooms");
  const statuses = await Promise.all(
    Array.from({ length: 18 }, async () => {
      const res = await fetch(site + "/rooms", { method: "POST" });
      await res.arrayBuffer();
      return res.status;
    })
  );
  assert.equal(statuses.filter(x => x === 201).length, 16 - n);
  assert.equal(statuses.filter(x => x === 429).length, n + 2);
});

test("缺绑定、缺站址、缺开房额度或显式关闭时拒绝开房", async () => {
  for (const options of [
    { gateway: { serviceBindings: {} } },
    { worker: { durableObjects: {} } },
    { worker: { bindings: { ROOMS_PER_30M: "1" } } },
    { worker: { bindings: { SITE: `http://127.0.0.1:${port + 1}` } } },
    { worker: { bindings: { SITE: `http://127.0.0.1:${port + 1}`, ROOMS_PER_30M: "0" } } }
  ]) {
    const local = start(port + 1, options);
    try {
      const res = await fetch(new URL("/rooms", await local.ready), { method: "POST" });
      await res.arrayBuffer();
      assert.equal(res.status, 503);
    } finally {
      await local.dispose();
    }
  }
});
