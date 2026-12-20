// 言 · 同一扇窗：只在显式开窗期间观察正在画的那段正文。入口另接，不导出到 window。
// 分享归这次打开的对话和当前版本。换答、改问、翻版本会替换 messages；正常起一问只往末尾追加。
let remoteShare = null;

/** @param {(event: any) => void} notify */
function openRemoteShare(notify) {
  const c = currentConversation(),
    scope = bootstrap.store,
    host = $("#messages");
  if (remoteShare || !c || !scope?.root || !host || typeof notify !== "function") return null;
  const branch = c.messages,
    directory = workRoot(c),
    owner = { root: scope.root, conversation: c.id };
  const controller = new AbortController(),
    { signal } = controller;
  let session = "",
    until = Infinity,
    version = 0,
    timer,
    expiry,
    dirty = false,
    sending = false,
    last = "",
    cut;
  const watch = new MutationObserver(changed),
    size = new ResizeObserver(changed);
  const share = { check, close: () => end("closed") };
  function current() {
    return (
      bootstrap.store === scope &&
      view === "chat" &&
      currentConversation() === c &&
      c.id === lastRenderedConvId &&
      c.messages === branch &&
      workRoot(c) === directory &&
      !runningElsewhere(c.id) &&
      !rewindingOver(c) &&
      !editingMessageId &&
      host.isConnected &&
      host === $("#messages") &&
      !$("#chat").classList.contains("hidden")
    );
  }
  function check() {
    if (remoteShare !== share) return false;
    if (!current()) end("changed");
    else if (Date.now() >= until) end("expired");
    return remoteShare === share;
  }
  function end(reason) {
    if (remoteShare !== share) return;
    remoteShare = null;
    clearTimeout(timer);
    clearTimeout(expiry);
    watch.disconnect();
    size.disconnect();
    // 取消长作业就是撤销，即使还没收到邀请也能关掉；不让迟到的回执作用到下一次开窗。
    controller.abort();
    last = "";
    try {
      notify({ t: "end", reason });
    } catch {}
  }
  function send(action, payload) {
    return bridge(`/api/remote/${action}`, { ...owner, session, ...payload }, AbortSignal.any([signal, AbortSignal.timeout(10000)]));
  }
  // 只标脏；发完再读最新 DOM，不为每个落墨动画或行迹开合排一张整帧。
  function changed() {
    if (!check() || !session) return;
    dirty = true;
    if (!sending && !timer) timer = setTimeout(publish, 120);
  }
  async function publish() {
    timer = null;
    if (!check()) return;
    dirty = false;
    sending = true;
    try {
      const { tree, cut: sourceCut } = remoteProjection(host);
      const frame = { width: host.clientWidth, theme: document.documentElement.dataset.theme, tree };
      const content = JSON.stringify([sourceCut, frame]);
      if (content === last) return;
      const result = await send("view", { version: ++version, view: frame, tail: true, cut: sourceCut });
      if (!check()) return;
      last = content;
      if (cut !== result.cut) {
        cut = result.cut;
        notify({ t: "cut", cut });
      }
    } catch {
      end("view");
    } finally {
      sending = false;
      if (dirty) changed();
    }
  }
  async function letter({ id, text }) {
    const status = await receiveRemoteLetter(c, text, check);
    if (check()) await send("receipt", { id, status });
  }
  function accept(event) {
    if (!check()) return;
    if (event.t === "end") return end(event.reason);
    if (event.t === "invite" && !session) {
      const { origin, room, view, ticket } = event;
      session = event.session;
      until = event.until;
      if (!check()) return;
      expiry = setTimeout(() => end("expired"), until - Date.now());
      watch.observe(host, { subtree: true, childList: true, characterData: true, attributeFilter: ["class", "hidden", "aria-hidden"] });
      watch.observe(document.documentElement, { attributeFilter: ["data-theme"] });
      size.observe(host);
      notify({ t: "invite", origin, room, view, ticket, until });
      void publish();
    } else if (session && event.t === "state") notify({ t: "state", state: event.state });
    // 不能等备寄再读下一行：期间可能已收到撤销。桥接同一时刻最多只投一封。
    else if (session && event.t === "post") void letter(event).catch(() => end("receipt"));
    else end("protocol");
  }
  async function listen() {
    try {
      if (!(await busReady()) || !check()) return;
      const response = await bridgeFetch("/api/remote/open", JSON.stringify(owner), signal);
      if (!response.ok) {
        await response.text();
        return end("unavailable");
      }
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let rest = "";
      while (check()) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
        rest = lines.pop();
        for (const line of lines) if (line) accept(JSON.parse(line));
      }
    } catch {
      end("offline");
    } finally {
      end("offline");
    }
  }
  if (!current()) return null;
  remoteShare = share;
  window.addEventListener("pagehide", share.close, { signal });
  void listen();
  return share;
}
