// 回环站只接电脑这一端；手机照 phone.js 用 Web Crypto 独立握手。不替换进程的 fetch 或 WebSocket。
import { createServer } from "node:http";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import { EventEmitter, once } from "node:events";

const sub = webcrypto.subtle;
const random = () => randomBytes(32).toString("hex");

// 只读本机 Node 客户端发的单帧消息，保留粘包中紧跟着的下一帧。
function wire(socket, head) {
  const queue = [],
    events = new EventEmitter();
  let bytes = head;
  function write(op, data) {
    const n = data.length;
    const h = Buffer.alloc(n < 126 ? 2 : n <= 65535 ? 4 : 10);
    h[0] = 128 | op;
    h[1] = n < 126 ? n : n <= 65535 ? 126 : 127;
    if (h.length === 4) h.writeUInt16BE(n, 2);
    if (h.length === 10) h.writeBigUInt64BE(BigInt(n), 2);
    socket.write(Buffer.concat([h, data]));
  }
  socket.on("error", () => socket.destroy());
  socket.on("close", () => events.emit("data"));
  socket.on("data", chunk => {
    bytes = Buffer.concat([bytes, chunk]);
    while (bytes.length >= 6) {
      const op = bytes[0] & 15,
        len = bytes[1] & 127;
      const i = len === 126 ? 4 : len === 127 ? 10 : 2;
      if (bytes.length < i + 4) break;
      const n = i === 2 ? len : i === 4 ? bytes.readUInt16BE(2) : Number(bytes.readBigUInt64BE(2));
      if (bytes.length < i + 4 + n) break;
      const data = bytes.subarray(i + 4, i + 4 + n);
      for (let k = 0; k < n; k++) data[k] ^= bytes[i + (k % 4)];
      bytes = bytes.subarray(i + 4 + n);
      if (op === 8) {
        line.code = data.length >= 2 ? data.readUInt16BE() : 1005;
        write(8, data);
        socket.end();
      } else if (op === 2) queue.push(data);
      else if (op === 9) write(10, data);
      else socket.destroy();
      events.emit("data");
    }
  });
  const line = {
    pair: () => write(1, Buffer.from("pair")),
    send: data => write(2, new Uint8Array(data)),
    async read(timed = true) {
      while (!queue.length) {
        if (socket.destroyed || line.code) throw Error("已断线");
        await once(events, "data", timed ? { signal: AbortSignal.timeout(5000) } : undefined);
      }
      return queue.shift();
    },
    drop: () => socket.destroy(),
    close(code) {
      const b = Buffer.alloc(2);
      b.writeUInt16BE(code);
      write(8, b);
    },
    closed: once(events, "closed").then(([code]) => code)
  };
  socket.once("close", () => events.emit("closed", line.code));
  return line;
}

function aes(ivNumber) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, ivNumber);
  return { name: "AES-GCM", iv };
}

export async function phone(line, room, ticket, resumeKey, joinKey) {
  line.pair();
  const first = await line.read();
  if (first.length !== 66 || first[0] > 1) throw Error("首帧不合");
  const alg = { name: "ECDH", namedCurve: "P-256" };
  const pair = await sub.generateKey(alg, false, ["deriveBits"]);
  const host = await sub.importKey("raw", first.subarray(1), alg, false, []);
  const raw = await sub.deriveBits({ name: "ECDH", public: host }, pair.privateKey, 256);
  const pub = new Uint8Array(await sub.exportKey("raw", pair.publicKey));
  const seed = await sub.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  const info = Buffer.concat([Buffer.from("yan1" + room), first, pub]);
  const salt = Buffer.from(first[0] ? resumeKey : ticket, "hex");
  const both = await sub.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, seed, 512);
  const up = await sub.importKey("raw", both.slice(0, 32), "AES-GCM", false, ["encrypt"]);
  const down = await sub.importKey("raw", both.slice(32), "AES-GCM", false, ["decrypt"]);
  let i = 0,
    j = 0,
    out = Promise.resolve();
  const peer = {
    resumed: !!first[0],
    drop: line.drop,
    close: line.close,
    closed: line.closed,
    send(q) {
      return (out = out.then(async () => line.send(await sub.encrypt(aes(++i), up, Buffer.from(JSON.stringify(q))))));
    },
    async read() {
      const data = await line.read();
      return JSON.parse(new TextDecoder().decode(await sub.decrypt(aes(++j), down, data)));
    }
  };
  line.send(pub);
  if ((await peer.read()).t !== "prove") throw Error("未收到握手证明");
  await peer.send({ t: "join", key: joinKey ?? resumeKey });
  return peer;
}

// const s = await station(); 把 s.origin 交给电脑，拿到邀请后 await s.join({room, ticket})。
// p.drop() 后仍以原邀请调用 s.join，模拟同页续接；结束时 s.close()。
export async function station(assets) {
  const rooms = new Map(),
    sockets = new Set();
  const server = createServer((req, res) => {
    if (assets?.has(req.url) && req.method === "GET") {
      const type = req.url.endsWith(".css") ? "text/css" : req.url.endsWith(".mjs") ? "text/javascript" : "text/html";
      return res
        .writeHead(200, {
          "Content-Type": type + ";charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'self'; connect-src 'self' ws://127.0.0.1:*; object-src 'none'"
        })
        .end(assets.get(req.url));
    }
    if (req.method !== "POST" || req.url !== "/rooms" || +req.headers["content-length"] !== 0) return res.writeHead(400).end();
    const room = random().slice(0, 32),
      desk = random(),
      view = random(),
      until = Date.now() + 1800000;
    rooms.set(room, { desk, view, until, resume: random(), lines: [], events: new EventEmitter() });
    res.writeHead(201, { "Content-Type": "application/json" }).end(JSON.stringify({ room, desk, view, until }));
  });
  server.on("upgrade", (req, socket, head) => {
    const match = /^\/([hv])\/([a-f0-9]{32})$/.exec(req.url);
    const r = rooms.get(match?.[2]);
    const mobile = match?.[1] === "v";
    if (mobile && (!assets || req.headers.origin !== `http://127.0.0.1:${server.address().port}`)) return socket.destroy();
    const parts = (req.headers["sec-websocket-protocol"] || "").split(/,\s*/);
    if (!r || parts.length !== 3 || parts[0] !== "yan1" || parts[1] !== (mobile ? r.view : r.desk) || !/^[0-9a-f]{64}$/.test(parts[2]))
      return socket.destroy();
    const slot = mobile ? "mobile" : "seat";
    if (r[slot] && r[slot] !== parts[2]) return socket.destroy();
    r[slot] = parts[2];
    const accept = createHash("sha1")
      .update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Protocol: yan1",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        ""
      ].join("\r\n")
    );
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    if (mobile) {
      const reader = wire(socket, head);
      r.handset = reader;
      // 两个真浏览器走同一站时只搬密文。任一方断开时同时换线。
      next(match[2]).then(
        host => {
          const pipe = async (a, b) => {
            try {
              for (;;) b.send(await a.read(false));
            } catch {
              b.close(a.code === 4003 ? 4003 : 4000);
            }
          };
          pipe(host, reader);
          pipe(reader, host);
          host.pair();
        },
        () => reader.drop()
      );
      return;
    }
    r.lines.push(wire(socket, head));
    r.events.emit("line");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  async function next(room) {
    const r = rooms.get(room);
    if (!r) throw Error("没有这间房");
    if (!r.lines.length) await once(r.events, "line", { signal: AbortSignal.timeout(5000) });
    return r.lines.shift();
  }
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    next,
    disconnect: room => rooms.get(room).handset.drop(),
    async join({ room, ticket, view }, { joinKey } = {}) {
      const line = await next(room);
      const r = rooms.get(room);
      if (view !== undefined && r.view !== view) throw Error("看台站票不合");
      return phone(line, room, ticket, r.resume, joinKey);
    },
    close() {
      server.close();
      server.closeAllConnections();
      for (const s of sockets) s.destroy();
    }
  };
}
