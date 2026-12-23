// yan1 看台接线。邀请由调用方交来；同页换线沿用席位和续接口令，不带走旧线的队列、密钥和序号。
const UP = 5000,
  DOWN = 262144,
  TAG = 16;
const utf8 = new TextEncoder();
const object = q => q !== null && typeof q === "object" && !Array.isArray(q);
const key = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");

function aes(n) {
  if (n > 0xffffffff) throw Error();
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, n);
  return { name: "AES-GCM", iv };
}

async function handshake(room, first, secret) {
  const sub = crypto.subtle;
  const alg = { name: "ECDH", namedCurve: "P-256" };
  const host = await sub.importKey("raw", first.subarray(1), alg, false, []);
  const pair = await sub.generateKey(alg, false, ["deriveBits"]);
  const pub = new Uint8Array(await sub.exportKey("raw", pair.publicKey));
  const raw = await sub.deriveBits({ name: "ECDH", public: host }, pair.privateKey, 256);
  const seed = await sub.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  const salt = Uint8Array.from(secret.match(/../g), s => parseInt(s, 16));
  const info = new Uint8Array([...utf8.encode("yan1" + room), ...first, ...pub]);
  const both = await sub.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, seed, 512);
  const up = await sub.importKey("raw", both.slice(0, 32), "AES-GCM", false, ["encrypt"]);
  const down = await sub.importKey("raw", both.slice(32), "AES-GCM", false, ["decrypt"]);
  let sent = 0,
    received = 0;
  return {
    pub,
    seal: plain => sub.encrypt(aes(++sent), up, plain),
    async open(data) {
      const plain = await sub.decrypt(aes(++received), down, data);
      const q = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain));
      if (!object(q)) throw Error();
      return q;
    }
  };
}

// 回调同步调用。onOpen 只表示 join 已交给这条线；send 返回 true 只表示本线收下，不保证送达。
export function connectReader(invite, { onOpen, onMessage, onOffline, onEnd, session } = {}) {
  const restore = invite === undefined;
  let { origin, room, view, until } = (restore ? session?.saved : invite) ?? {};
  let ticket = invite?.ticket;
  invite = undefined;
  let seat, resume, current, expiry, redial;
  let attempts = 0,
    failures = 0,
    offline = false,
    ended = false;

  function notify(fn, ...args) {
    try {
      fn?.(...args);
    } catch {
      finish("callback");
    }
  }
  function hangup() {
    const c = current;
    current = undefined;
    if (!c) return;
    c.keys = undefined;
    clearTimeout(c.closing);
    clearTimeout(c.alarm);
    try {
      c.ws.close(4000);
    } catch {}
  }
  function finish(reason) {
    if (ended) return;
    ended = true;
    clearTimeout(expiry);
    clearTimeout(redial);
    hangup();
    seat = resume = ticket = view = undefined;
    notify(onEnd, reason);
  }
  function live() {
    if (!ended && Date.now() >= until) finish("expired");
    return !ended;
  }
  const active = c => c === current && live();
  function retry(c, closed = false) {
    if (!active(c)) return;
    // 唤醒或写失败可能撞上关闭握手。先让 close 交出终止码；重复唤醒不延长等待。
    if (!closed && c.ws.readyState === 2) {
      c.closing ??= setTimeout(() => retry(c, true), 5000);
      return;
    }
    hangup();
    if (attempts >= 40) return finish("retries");
    redial = setTimeout(dial, Math.min(30000, 350 * 2 ** failures++));
    if (!offline) {
      offline = true;
      notify(onOffline);
    }
  }
  function arm(c, ms) {
    clearTimeout(c.alarm);
    c.deadline = ms && Date.now() + ms;
    if (ms) c.alarm = setTimeout(() => retry(c), ms);
  }
  function write(c, bytes) {
    if (!active(c)) return false;
    try {
      if (c.ws.readyState === 1) {
        c.ws.send(bytes);
        return true;
      }
    } catch {}
    retry(c);
    return false;
  }

  // 两向分别串行。还在等 Web Crypto 的包也算积压；拒收不占序号，已封包却没送成只能换线。
  function send(q) {
    const c = current;
    if (!c?.online || !live() || !object(q)) return false;
    let plain;
    try {
      const json = JSON.stringify(q);
      if (json[0] !== "{" || json.length + TAG > UP) return false;
      plain = utf8.encode(json);
    } catch {
      return false;
    }
    const size = plain.length + TAG;
    if (!active(c) || size > UP || c.ws.readyState !== 1 || c.outCount >= 16 || c.queued + c.ws.bufferedAmount + size > 2 * UP)
      return false;
    c.queued += size;
    c.outCount++;
    c.out = c.out
      .then(async () => {
        if (active(c)) write(c, await c.keys.seal(plain));
        c.queued -= size;
        c.outCount--;
      })
      .catch(() => retry(c));
    return true;
  }

  async function receive(c, data) {
    if (!active(c)) return;
    if (!c.keys) {
      const first = new Uint8Array(data);
      if (first.length !== 66 || first[0] > 1 || first[1] !== 4) throw Error();
      c.resumed = first[0] === 1;
      const secret = c.resumed ? resume : ticket;
      if (!secret) throw Error();
      arm(c, 5000);
      const keys = await handshake(room, first, secret);
      if (!active(c)) return;
      c.keys = keys;
      write(c, keys.pub);
      return;
    }
    const q = await c.keys.open(data);
    if (!active(c)) return;
    if (!c.online) {
      if (q.t !== "prove") throw Error();
      // 首次 join 也可能丢：电脑仍报首接时重新选口令，不把旧续接口令交给首接方。
      if (c.resumed) ticket = undefined;
      else resume = random();
      // 电脑一收到 join 就废首邀。发出前留下续接资格，不等首帧，也绝不存首接口令。
      session?.remember({ origin, room, view, until, seat, resume });
      const join = utf8.encode(JSON.stringify({ t: "join", key: resume }));
      if (!write(c, await c.keys.seal(join))) return;
      arm(c, 0);
      c.online = true;
      failures = 0;
      offline = false;
      notify(onOpen);
      return;
    }
    ticket = undefined;
    if (q.t === "stop") return finish("ended");
    if (q.t === "pong") {
      if (c.check && q.check === c.check) {
        c.check = undefined;
        arm(c, 0);
      }
      return;
    }
    if (q.t === "ping") {
      if (!key(q.check)) throw Error();
      if (!send({ t: "pong", check: q.check })) retry(c);
      return;
    }
    if (q.t === "prove" || q.t === "join") throw Error();
    notify(onMessage, q);
  }

  function dial() {
    if (current || !live()) return;
    attempts++;
    let ws;
    try {
      ws = new WebSocket(origin.replace(/^http/, "ws") + "/v/" + room, ["yan1", view, seat]);
      ws.binaryType = "arraybuffer";
    } catch {
      return finish("dial");
    }
    const c = (current = { ws, in: Promise.resolve(), out: Promise.resolve(), inCount: 0, outCount: 0, pending: 0, queued: 0 });
    arm(c, 10000);
    ws.onopen = () => {
      if (!active(c)) return;
      if (ws.protocol !== "yan1") return finish("protocol");
      arm(c, 10000);
    };
    ws.onmessage = ({ data }) => {
      if (!active(c)) return;
      if (!(data instanceof ArrayBuffer) || data.byteLength <= TAG || data.byteLength > DOWN) return finish("protocol");
      c.pending += data.byteLength;
      if (++c.inCount > 32 || c.pending > 2 * DOWN) return retry(c);
      c.in = c.in
        .then(async () => {
          await receive(c, data);
          c.pending -= data.byteLength;
          c.inCount--;
        })
        .catch(() => {
          if (active(c)) finish("protocol");
        });
    };
    ws.onerror = () => retry(c);
    ws.onclose = ({ code }) => {
      if (!active(c)) return;
      if (code === 4001) return finish("replaced");
      if (code === 4002) return finish("protocol");
      if (code === 4003) return finish("ended");
      retry(c, true);
    };
  }

  // 页面负责把恢复可见、回到前台或网络恢复交给 wake；平时不发心跳。
  function wake() {
    if (!seat || !live()) return;
    const c = current;
    if (!c) {
      clearTimeout(redial);
      return dial();
    }
    if (c.ws.readyState > 1 || (c.deadline && Date.now() >= c.deadline)) return retry(c);
    if (!c.online || c.check) return;
    c.check = random();
    arm(c, 5000);
    if (!send({ t: "ping", check: c.check })) retry(c);
  }

  queueMicrotask(async () => {
    if (ended) return;
    try {
      if (typeof origin !== "string" || origin !== location.origin) throw Error();
      const u = new URL(origin);
      const local = u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
      if (u.origin !== origin || (!local && u.protocol !== "https:")) throw Error();
      if (typeof room !== "string" || !/^[a-f0-9]{32}$/.test(room) || !key(view)) throw Error();
      if (restore) {
        const { seat, resume, pending } = session.saved;
        if (!key(seat) || !key(resume) || view === resume || (pending !== undefined && !key(pending))) throw Error();
      } else if (!key(ticket) || view === ticket) throw Error();
      if (!Number.isSafeInteger(until) || until > Date.now() + 1800000) throw Error();
      if (!live()) return;
      if (!crypto.subtle) return finish("unavailable");
      if (session && !(await session.claim(room))) return finish("replaced");
      if (!live()) return;
      // wake 也认 seat；拿到锁以前不能让 pageshow 抢先拨号。
      if (restore) ({ seat, resume } = session.saved);
      else seat = random();
      expiry = setTimeout(() => finish("expired"), until - Date.now());
      dial();
    } catch {
      finish("invite");
    }
  });
  return {
    send,
    reconnect: () => {
      if (current?.online) retry(current);
    },
    close: () => finish("closed"),
    wake
  };
}
