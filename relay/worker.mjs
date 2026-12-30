import { DurableObject } from "cloudflare:workers";

const lifetime = 30 * 60 * 1000;
const deny = status => new Response(null, { status });
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const digest = async text => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
const other = side => (side === "h" ? "v" : "h");

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.SITE || !env.STATIONS?.getByName) return deny(503);
    if (url.origin !== env.SITE || (url.protocol !== "https:" && url.hostname !== "127.0.0.1") || url.href.includes("?")) return deny(404);
    const origin = request.headers.get("Origin");
    // 全站只有一个固定对象，来路不明的房号既不能创建对象，也不能写表。
    const station = () => env.STATIONS.getByName("station");
    if (url.pathname === "/rooms") {
      if (request.method !== "POST") return deny(405);
      if (origin !== null) return deny(403);
      // Node 空 POST 经绑定后也可能有一条长度为零的流，不读入外来正文。
      if (request.body && request.headers.get("Content-Length") !== "0") return deny(400);
      // 只有显式给出有效的开房额度才开放，示例的 0 也关闭。
      if (typeof env.ROOMS_PER_30M !== "string" || !/^(?:[1-9]|[1-5]\d|6[0-4])$/.test(env.ROOMS_PER_30M)) return deny(503);
      return station().fetch("https://station/rooms", { method: "POST" });
    }
    const match = /^\/(h|v)\/([a-f0-9]{32})$/.exec(url.pathname);
    if (!match || request.method !== "GET") return deny(404);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return deny(426);
    if (origin !== (match[1] === "h" ? null : url.origin)) return deny(403);
    const protocol = /^yan1,[ \t]*([0-9a-f]{64}),[ \t]*([0-9a-f]{64})$/.exec(request.headers.get("Sec-WebSocket-Protocol") || "");
    if (!protocol) return deny(403);
    // 不转交原始票，也不采信外部传进来的内部头。
    return station().fetch("https://station" + url.pathname, {
      headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "yan1", "X-Ticket": await digest(protocol[1]), "X-Seat": protocol[2] }
    });
  }
};

export class Station extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS rooms (
      room TEXT PRIMARY KEY, desk TEXT, view TEXT, until INTEGER NOT NULL,
      joins INTEGER DEFAULT 0, packets INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0
    )`);
  }

  async create() {
    const room = random(16),
      desk = random(32),
      view = random(32);
    const hashes = await Promise.all([digest(desk), digest(view)]);
    // 最后一个 await 之后才数房、落账。撤销只抹票，不返还这半小时的名额。
    const now = Date.now(),
      until = now + lifetime;
    if (this.sql.exec("SELECT count(*) AS n FROM rooms WHERE until > ?", now).one().n >= Number(this.env.ROOMS_PER_30M)) return deny(429);
    this.sql.exec("INSERT INTO rooms (room,desk,view,until) VALUES (?,?,?,?)", room, ...hashes, until);
    await this.schedule();
    return Response.json({ room, desk, view, until }, { status: 201, headers: { "Cache-Control": "no-store" } });
  }

  schedule() {
    const next = this.sql.exec("SELECT min(until) AS t FROM rooms").one().t;
    if (next !== null) return this.ctx.storage.setAlarm(next);
  }

  alarm() {
    const now = Date.now();
    for (const { room } of this.sql.exec("DELETE FROM rooms WHERE until <= ? RETURNING room", now)) {
      for (const socket of this.ctx.getWebSockets(room)) this.retire(socket, 4003);
    }
    return this.schedule();
  }

  current(room, side) {
    return this.ctx.getWebSockets(room + side).find(socket => socket.deserializeAttachment()?.alive);
  }

  revoke(room) {
    // 只清双票，房间记录仍占用名额直到原期限。
    this.sql.exec("UPDATE rooms SET desk = NULL, view = NULL WHERE room = ?", room);
  }

  retire(socket, code = 4000) {
    if (!socket) return;
    // 先作废：换线后迟来的收包、关闭（包括 4003）都不能碰新线。
    socket.serializeAttachment({ alive: false });
    try {
      socket.close(code);
    } catch {}
  }

  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/rooms") return this.create();
    const [, side, room] = path.split("/");
    const row = this.sql.exec("SELECT * FROM rooms WHERE room = ?", room).toArray()[0];
    if (!row?.desk || Date.now() >= row.until) return deny(410);
    if (request.headers.get("X-Ticket") !== (side === "h" ? row.desk : row.view)) return deny(403);
    if (row.joins >= 80) return deny(429);
    this.sql.exec("UPDATE rooms SET joins = joins + 1 WHERE room = ?", room);
    const seat = request.headers.get("X-Seat");
    const old = this.current(room, side),
      peer = this.current(room, other(side));
    if (old) {
      if (old.deserializeAttachment().seat !== seat) return deny(409);
      this.retire(old, 4001);
      this.retire(peer);
    }
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket, [room, room + side]);
    socket.serializeAttachment({ alive: true, room, side, seat, until: row.until, at: Date.now(), left: 100 });
    if (!old && peer) (side === "h" ? socket : peer).send("pair");
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "yan1" } });
  }

  webSocketMessage(socket, data) {
    const a = socket.deserializeAttachment();
    if (!a?.alive) return;
    const peer = this.current(a.room, other(a.side)),
      now = Date.now();
    a.left = Math.min(100, a.left + (now - a.at) * 0.04) - 1;
    a.at = now;
    if (now >= a.until) {
      this.retire(socket, 4003);
      this.retire(peer, 4003);
      return;
    }
    if (!peer || a.left < 0 || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > (a.side === "v" ? 5000 : 262144)) {
      this.retire(socket, 4002);
      this.retire(peer);
      return;
    }
    const spent = this.sql.exec(
      `UPDATE rooms SET packets = packets + 1, bytes = bytes + ?1
      WHERE room = ?2 AND desk IS NOT NULL AND packets < 4096 AND bytes + ?1 <= 8388608 RETURNING packets`,
      data.byteLength,
      a.room
    );
    if (!spent.toArray().length) {
      // 总量超支由站端直接撤房，不能指望已作废的线在关闭回调里清票。
      this.revoke(a.room);
      this.retire(socket, 4003);
      this.retire(peer, 4003);
      return;
    }
    socket.serializeAttachment(a);
    try {
      peer.send(data);
    } catch {
      this.retire(socket);
      this.retire(peer);
    }
  }

  webSocketClose(socket, code) {
    const a = socket.deserializeAttachment();
    if (a?.alive) {
      const current = this.current(a.room, a.side);
      // 有的运行时在回调前已把关闭的线从活线表里摘掉。
      if (!current || current === socket) {
        const byDesk = a.side === "h" && code === 4003;
        if (byDesk) this.revoke(a.room);
        this.retire(this.current(a.room, other(a.side)), byDesk ? 4003 : 4000);
      }
    }
    this.retire(socket, code);
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
