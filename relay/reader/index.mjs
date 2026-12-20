import { connectReader } from "./channel.mjs";
import { applyFrame } from "./frame.mjs";
import { mountPaper } from "./paint.mjs";

const statuses = new Set(["ok", "busy", "draft", "denied", "unknown", "missing", "pending", "conflict", "limit"]);
const encoder = new TextEncoder();

// 外壳只交一次邀请、一处专用滚动容器。草稿归外壳，内核不留正文以外的聊天副本，也不落盘。
export function openReader(port, invite, notify = () => {}) {
  const paper = mountPaper(port);
  const ctrl = new AbortController();
  const doc = port.ownerDocument,
    win = doc.defaultView;
  let frame,
    pending,
    ended = false;
  const line = connectReader(invite, {
    onOpen() {
      frame = undefined;
      // 只有这次接入后收到的整帧才可作新基准。旧信可以在首帧之前查，但永不重投。
      if (pending && !line.send({ t: "query", id: pending })) line.reconnect();
    },
    onMessage(q) {
      if (q.t === "ack") {
        if (!pending || q.id !== pending || !statuses.has(q.status)) return;
        if (q.status !== "pending") pending = undefined;
        notify({ t: "ack", id: q.id, status: q.status });
        return;
      }
      if (q.t !== "view") return;
      let next;
      try {
        next = applyFrame(frame, q);
      } catch {
        return line.reconnect();
      }
      paper.draw(next.view);
      if (!line.send({ t: "drawn", n: next.n })) return line.reconnect();
      frame = next;
      const { cut, width, theme } = frame.view;
      notify({ t: "view", n: frame.n, cut, width, theme });
    },
    onOffline() {
      frame = undefined;
      notify({ t: "offline" });
    },
    onEnd(reason) {
      ended = true;
      ctrl.abort();
      paper.close();
      frame = pending = undefined;
      notify({ t: "end", reason });
    }
  });
  invite = undefined;
  const wake = () => {
    if (!doc.hidden) line.wake();
  };
  for (const name of ["pageshow", "online"]) win.addEventListener(name, wake, { signal: ctrl.signal });
  doc.addEventListener("visibilitychange", wake, { signal: ctrl.signal });
  win.addEventListener(
    "pagehide",
    event => {
      if (!event.persisted) line.close();
    },
    { signal: ctrl.signal }
  );
  function post(text) {
    if (ended || !frame || frame.view.cut === "block" || pending) return null;
    if (typeof text !== "string" || text.length > 4096 || !text.trim() || encoder.encode(text).length > 4096) return null;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
    const q = { t: "post", id, text };
    if (encoder.encode(JSON.stringify(q)).length + 16 > 5000) return null;
    if (!line.send(q)) {
      line.reconnect();
      return null;
    }
    pending = id;
    return id;
  }
  return { post, wake: line.wake, close: line.close };
}
