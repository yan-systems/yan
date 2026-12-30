// 电脑主动拨号。站票、席位只管进房；邀请及续接口令只在两端使用。每拨重做握手，不重放业务消息。
"use strict";
const { createECDH, hkdfSync, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } = require("node:crypto");

const LIFETIME = 30 * 60_000;
const DOWN = 262144,
  UP = 5000,
  TAG = 16;
const secret = () => randomBytes(32).toString("hex");
const validKey = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const object = q => q !== null && typeof q === "object" && !Array.isArray(q);

function site(origin) {
  const u = new URL(origin);
  const loopback = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if ((!loopback && u.protocol !== "https:") || u.username || u.password || u.href !== u.origin + "/") throw Error();
  return u.origin;
}

async function createRoom(post, base, signal) {
  const res = await post(base + "/rooms", { method: "POST", redirect: "error", signal });
  if (res.status !== 201 || res.redirected || !res.body) throw Error();
  const chunks = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > 4096) throw Error();
    chunks.push(part);
  }
  const { room, desk, view, until } = JSON.parse(Buffer.concat(chunks).toString());
  if (typeof room !== "string" || !/^[a-f0-9]{32}$/.test(room) || !validKey(desk) || !validKey(view) || desk === view) throw Error();
  if (!Number.isSafeInteger(until) || until > Date.now() + LIFETIME) throw Error();
  return { room, desk, view, until };
}

// yan1：方向按手机看，前半上行、后半下行。两向各自从 1 数起，末 4 字节大端，与手机一致。
function nonce(n) {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(n, 8);
  return iv;
}

function handshake(room, salt, resumed) {
  const key = createECDH("prime256v1");
  const first = Buffer.concat([Buffer.from([resumed ? 1 : 0]), key.generateKeys()]);
  function derive(peer) {
    if (peer.length !== 65 || peer[0] !== 4) throw Error();
    const info = Buffer.concat([Buffer.from("yan1" + room), first, peer]);
    const keys = Buffer.from(hkdfSync("sha256", key.computeSecret(peer), Buffer.from(salt, "hex"), info, 64));
    const up = keys.subarray(0, 32),
      down = keys.subarray(32);
    let sent = 0,
      received = 0;
    return {
      seal(plain) {
        const cipher = createCipheriv("aes-256-gcm", down, nonce(++sent));
        return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
      },
      open(data) {
        if (data.length <= TAG) throw Error();
        const cipher = createDecipheriv("aes-256-gcm", up, nonce(++received));
        cipher.setAuthTag(data.subarray(-TAG));
        const bytes = Buffer.concat([cipher.update(data.subarray(0, -TAG)), cipher.final()]);
        const q = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        if (!object(q)) throw Error();
        return q;
      }
    };
  }
  return { first, derive };
}

// 第二参只供独立测试替换网络与时钟。外部只收到固定枚举，站的回话、异常和关线理由都不透传。
function connect(
  { origin, onReady, onState, onMessage, onEnd },
  { fetch: post = globalThis.fetch, WebSocket: Socket = globalThis.WebSocket, later = setTimeout, cancel = clearTimeout } = {}
) {
  const request = new AbortController();
  let base, room, desk, view, until, seat, ticket, resume;
  let current, alarm, expiry, state;
  let ended = false,
    ready = false,
    attempts = 0,
    failures = 0;

  function notify(fn, value) {
    try {
      fn?.(value);
    } catch {
      finish("callback");
    }
  }
  function change(next) {
    if (ready && !ended && state !== next) {
      state = next;
      notify(onState, next);
    }
  }
  function hangup(c, code) {
    try {
      c?.ws.close(code);
    } catch {}
  }
  function finish(reason) {
    if (ended) return;
    ended = true;
    cancel(alarm);
    cancel(expiry);
    request.abort();
    const c = current;
    current = undefined;
    if (!reason && c?.online && c.ws.readyState === 1) {
      try {
        c.ws.send(c.keys.seal(Buffer.from('{"t":"stop"}')));
      } catch {}
    }
    hangup(c, 4003);
    desk = seat = ticket = resume = view = undefined;
    if (reason) notify(onEnd, reason);
  }
  function live() {
    if (!ended && Date.now() >= until) finish("expired");
    return !ended;
  }
  function retry(c) {
    if (c !== current || !live()) return;
    current = undefined;
    cancel(alarm);
    hangup(c, 4000);
    if (attempts >= 40) return finish("retries");
    alarm = later(dial, Math.min(30000, 350 * 2 ** failures++));
    change("offline");
  }

  function receive(c, data) {
    if (!c.pair && !c.keys) {
      // 等人到场不设短限；站发 pair 后才开始计握手时间。
      if (data !== "pair") throw Error();
      alarm = later(() => retry(c), 5000);
      c.pair = handshake(room, resume || ticket, !!resume);
      c.ws.send(c.pair.first);
      return;
    }
    if (!(data instanceof ArrayBuffer) || data.byteLength > UP) throw Error();
    const bytes = Buffer.from(data);
    if (!c.keys) {
      c.keys = c.pair.derive(bytes);
      c.pair = undefined;
      c.ws.send(c.keys.seal(Buffer.from('{"t":"prove"}')));
      return;
    }
    const q = c.keys.open(bytes);
    if (c.online) return notify(onMessage, q);
    if (q.t !== "join" || !validKey(q.key) || (resume && !timingSafeEqual(Buffer.from(resume), Buffer.from(q.key)))) throw Error();
    cancel(alarm);
    resume = q.key;
    ticket = undefined;
    failures = 0;
    c.online = true;
    change("online");
  }

  function dial() {
    if (!live()) return;
    attempts++;
    let ws;
    try {
      ws = new Socket(base.replace(/^http/, "ws") + "/h/" + room, ["yan1", desk, seat]);
    } catch {
      return finish("dial");
    }
    const c = (current = { ws, online: false });
    ws.binaryType = "arraybuffer";
    alarm = later(() => retry(c), 10000);
    ws.onopen = () => {
      if (c !== current || !live()) return;
      cancel(alarm);
      if (ws.protocol !== "yan1") return finish("protocol");
      if (!ready) {
        ready = true;
        notify(onReady, { room, view, ticket, until });
      }
      change("waiting");
    };
    ws.onmessage = e => {
      if (c !== current || !live()) return;
      try {
        receive(c, e.data);
      } catch {
        retry(c);
      }
    };
    ws.onerror = () => retry(c);
    ws.onclose = e => {
      if (c !== current || !live()) return;
      if (e.code === 4001) return finish("replaced");
      if (e.code === 4002) return finish("protocol");
      if (e.code === 4003) return finish("ended");
      retry(c);
    };
  }

  function send(q) {
    const c = current;
    if (!c?.online || !live()) return false;
    let plain;
    try {
      if (!object(q)) return false;
      const json = JSON.stringify(q);
      if (json[0] !== "{" || Buffer.byteLength(json) + TAG > DOWN) return false;
      plain = Buffer.from(json);
    } catch {
      return false;
    }
    // 拒收不能消耗序号；一旦封包后发送失败，这一拨就不能再用。
    if (c !== current || !live() || c.ws.readyState !== 1 || c.ws.bufferedAmount + plain.length + TAG > 2 * DOWN) return false;
    try {
      c.ws.send(c.keys.seal(plain));
      return true;
    } catch {
      retry(c);
      return false;
    }
  }

  async function start() {
    if (ended) return;
    alarm = later(() => finish("timeout"), 10000);
    base = site(origin);
    const created = await createRoom(post, base, request.signal);
    if (ended) return;
    ({ room, desk, view, until } = created);
    if (!live()) return;
    cancel(alarm);
    expiry = later(() => finish("expired"), until - Date.now());
    seat = secret();
    ticket = secret();
    dial();
  }
  queueMicrotask(() => start().catch(() => finish("room")));
  return {
    send,
    reconnect: () => {
      if (current?.online) retry(current);
    },
    close: () => finish(undefined)
  };
}

module.exports = { connect };
