// 一扇窗 = 原页总线上的一个长作业。断的是手机就等重接；断的是原页就撤权。
// 桥接不读对话文件、不碰租约，收到的唯一动作是请原页寄一段纯文本。
"use strict";
const { randomBytes, createHash } = require("node:crypto");
const { project, patch } = require("./view.js");
const { connect } = require("./link.js");

const validId = id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
const outcomes = new Set(["ok", "busy", "draft", "denied", "unknown"]);

module.exports = function remote({ route, ownerOf, origin, dial = connect }) {
  let current;
  function stop() {
    current?.end("closed");
  }

  function open({ root, conversation }, _req, res) {
    const owner = ownerOf(res);
    if (!owner || typeof root !== "string" || !root || typeof conversation !== "string" || !conversation || conversation.length > 128)
      throw Error("请从原页开启分享");
    if (!origin) throw Error("尚未启用远程看台");
    if (current) throw Error("已有一扇窗正在分享");
    const session = randomBytes(32).toString("hex");
    const receipts = new Map();
    let line,
      online = false,
      pending = null,
      latest,
      sent,
      readable = false,
      version = 0,
      n = 0,
      base = 0;
    const share = { owner, session, conversation, end, publish, settle };
    const live = () => current === share && !res.destroyed && !res.writableEnded;
    function end(reason) {
      if (current !== share) return;
      current = null;
      clearTimeout(deadline);
      line?.close();
      if (!res.destroyed && !res.writableEnded) res.end(JSON.stringify({ t: "end", reason }) + "\n");
    }
    function emit(value) {
      if (!live()) return;
      // 不让一个已不读事件的页签积压来信。中途失败不改投其它页。
      if (!res.write(JSON.stringify(value) + "\n")) end("stalled");
    }
    function tell(q) {
      if (live() && online && !line.send(q)) line.reconnect();
    }
    function state(state) {
      if (!live()) return;
      online = state === "online";
      sent = undefined;
      readable = false;
      base = n = 0;
      clearTimeout(deadline);
      emit({ t: "state", state });
      flush();
    }
    // 最多一帧在路上；等手机画完，只补到最新一帧。重接后不能引用上条线的基帧。
    function flush() {
      if (!online || !live() || n !== base || !latest || latest.text === sent?.text) return;
      const delta = patch(++n, base, sent?.text || "", latest.text);
      sent = latest;
      // 手机冻结时可能来不及确认。换线重发整帧，不因手机挂起就撤掉电脑的分享。
      deadline = setTimeout(() => line.reconnect(), 30000);
      tell(delta);
    }
    function publish(body) {
      if (!Number.isSafeInteger(body.version) || body.version <= version) throw Error("正文版本已过时");
      latest = project(body.view, body.tail, body.cut);
      version = body.version;
      flush();
      return { ok: true, cut: latest.cut };
    }
    function ack(id, status) {
      tell({ t: "ack", id, status });
    }
    function settle({ id, status }) {
      if (!pending || pending !== id || !outcomes.has(status)) throw Error("没有这封待确认的来信");
      receipts.get(id).status = status;
      pending = null;
      ack(id, status);
    }
    function receive(q) {
      if (!live() || !online || !q) return;
      if (q.t === "ping" && validId(q.check)) return tell({ t: "pong", check: q.check });
      if (q.t === "drawn" && q.n === n && n > base) {
        base = n;
        readable = sent.cut !== "block";
        clearTimeout(deadline);
        return flush();
      }
      const { id, text } = q;
      if (!validId(id)) return;
      const old = receipts.get(id);
      if (q.t === "query") return ack(id, old?.status || "missing");
      if (q.t !== "post" || typeof text !== "string" || !text.trim() || Buffer.byteLength(text) > 4096) return;
      const sig = createHash("sha256").update(text, "utf16le").digest("hex");
      if (old) return ack(id, old.sig === sig ? old.status : "conflict");
      // 手机已画的、正在传的、排队等发的，任一为末块超限都暂不接新信。查旧信不受影响。
      if (!readable || sent?.cut === "block" || latest?.cut === "block" || pending) return ack(id, "busy");
      if (receipts.size >= 100) return ack(id, "limit");
      // 先占号再交原页。未获原页确认，哪怕手机重接也只查不重投。
      receipts.set(id, { sig, status: "pending" });
      pending = id;
      emit({ t: "post", id, text });
    }
    let deadline;
    res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
    current = share;
    res.once("close", () => end("closed"));
    try {
      line = dial({
        origin,
        onReady: ({ room, view, ticket, until }) => emit({ t: "invite", session, room, view, ticket, until, origin }),
        onState: state,
        onMessage: receive,
        onEnd: end
      });
    } catch {
      end("unavailable");
    }
  }

  function owned(action) {
    return (body, _req, res) => {
      const share = current;
      if (
        typeof body.root !== "string" ||
        !body.root ||
        !share ||
        share.owner !== ownerOf(res) ||
        share.session !== body.session ||
        share.conversation !== body.conversation
      )
        throw Error("分享已结束或不属于本页");
      return action(share, body) ?? { ok: true };
    };
  }
  return {
    stop,
    routes: {
      "POST /api/remote/open": route(open, undefined, { limit: 8192 }),
      "POST /api/remote/view": route(
        owned((s, body) => s.publish(body)),
        undefined,
        { limit: 1024 * 1024 }
      ),
      "POST /api/remote/receipt": route(
        owned((s, body) => s.settle(body)),
        undefined,
        { limit: 8192 }
      ),
      "POST /api/remote/close": route(owned(stop), undefined, { limit: 8192 })
    }
  };
};
