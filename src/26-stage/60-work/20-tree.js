// 言 · 工作区 · 目录树与刷新：路径归一、根/对话同步、展开分支、搜索、改动同步与磁盘比对
/** 开头的斜杠：POSIX 的根（/Users/…）、UNC 的 //host，不算一级，拼回去时要留在前头；Windows 的 E:/ 归第一级自己带着 */
function workLead(path) {
  const lead = /^\/+/.exec(slashed(path));
  return lead ? lead[0] : "";
}
/** 路径按层拆开：E:/项目/Note → E: › 项目 › Note */
function workParts(path) {
  const text = slashed(path),
    lead = workLead(text);
  return text.slice(lead.length).split("/").filter(Boolean);
}
/** 前 end 级拼回去：POSIX 上丢了开头那一道斜杠就成了相对路径，下一趟列目录会落到桥接的工作目录去 */
function workAt(path, parts, end) {
  return workLead(path) + parts.slice(0, end).join("/");
}
/** 目录的规范写法：折叠 . 与 ..、去掉重复与末尾的斜杠；大小写照原样，显示与请求都用它 */
function workCleanDir(path) {
  const value = slashed(path);
  if (!value) return "";
  const lead = workLead(value),
    parts = [];
  for (const part of value.slice(lead.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return (value.startsWith("/") ? lead : "") + parts.join("/");
}
/** 是不是同一条路径：规范写法之上，盘符与 UNC 按 Windows 语义不分大小写，POSIX 不（/tmp 与 /TMP 是两处） */
function workPathKey(path) {
  const clean = workCleanDir(path);
  return /^(?:[a-z]:|\/\/)/i.test(clean) ? clean.toLowerCase() : clean;
}
// 对话已有工作目录就用它；还没发出第一问的欢迎页跟目录签待绑的目录（组的默认目录也算）。
// 工作区说的是目录，不是对话：绑的目录没变，换对话（含首问从欢迎页发出）只换「改动」的所属，树、页签与终端都留着；
// 绑的目录变了才换根、清旧的。手选的展示根恰好已在新的绑定目录上时，也不清。
function workFollowConversation() {
  const c = currentConversation(),
    dir = slashed(currentWorkdir() || archiveDir()),
    // 同一个目录换一种写法（带 ./、末尾多一道斜杠）不算换根：首问准备后写给对话的是规范路径，
    // 这里要比「是不是同一处」，不能比字符串
    key = workPathKey(dir),
    id = c?.id || "",
    previous = work.context;
  if (previous && previous.id === id && previous.root === key) return false;
  const rootChanged = !previous || previous.root !== key;
  work.context = { id, root: key };
  if (rootChanged && workPathKey(work.root) !== key) workSetRoot(dir);
  return true;
}
// render() 在切换对话、绑定或解绑目录时都会走到这里；平时重画只比一个标记，不读盘。
function workSyncConversation() {
  if (!work.open) return;
  if (workFollowConversation()) {
    // 同一目录换对话：diff 页签归上一段，先撤再画；换根时 workSetRoot 已清过
    workSyncChangeReply();
    workPaint();
    if (work.root) void workRefresh();
  } else if (workSyncChangeReply()) {
    workPaint();
    if (work.mode === "changes") void workRefresh();
  }
}
function workEnter() {
  work.open = true;
  workFollowConversation();
  workSyncChangeReply();
  stageRender();
  // 切面立即停推流：同一帧内网页与工作区来回切换时，尺寸观察可能合并掉中间变化。
  stageWake();
  if (work.active >= 0) workActivate(work.active);
  void workRefresh();
}
function workLeave() {
  if (!work.open) return;
  work.open = false;
  workCloseViewer();
  stageRender();
}
/** 游目里开着预览时，收起、切走或换对话先把它关上：那一层是这一面的，不该跟着到别处去 */
function workCloseViewer() {
  const viewer = $("#fileViewer");
  if (!viewer?.classList?.contains("in-stage") || !isShown("#fileViewer")) return;
  workRememberPosition();
  closeFileViewer();
}
/** 预览顶栏的关闭（× 与 Esc）：关的应是「这一份文件」。工作区里从文档的引用点开的另一份没有页签，
 * 先回到页签那一份；页签本就在看，才关掉页签——否则退出新看的一份，会把原来那份一起收走。 */
function workClosePreview() {
  if (workViewingTarget().borrowed) {
    void workActivate(work.active);
    return;
  }
  workCloseTab(work.active);
}
/** 选一处目录：系统的选夹子窗（与卷宗「收入文件」同一个口，见 server/work/picker.js） */
async function workPick() {
  const context = work.context,
    root = work.root;
  try {
    const { paths } = await bridge("/api/work/pick", {});
    if (!paths?.[0] || !work.open || work.context !== context || work.root !== root) return;
    workSetRoot(paths[0]);
    workPaint();
    await workRefresh();
  } catch (error) {
    toast(t`打开失败：${errorDetail(error, 80)}`);
  }
}
/** 点路径里的一级或子目录，都走这一条 */
function workEnterDir(path) {
  const root = slashed(String(path || ""));
  if (!root || workPathKey(root) === workPathKey(work.root)) return;
  workSetRoot(root);
  workPaint();
  void workRefresh();
}
// 根、列表、页签和展开状态一起换，并作废旧请求。
function workSetRoot(root) {
  workCloseViewer();
  workResetWorkspace();
  ++work.rootRev;
  work.root = workCleanDir(root);
  workResetRows();
  work.mode = "list";
}
// ---------- 列 ----------
function workResetWorkspace() {
  work.expanded.clear();
  work.branches.clear();
  workPositions.clear();
  workTextFiles.clear();
  work.creating = null;
  work.renaming = "";
  workDropInlineTicket();
  work.searchDir = "";
  for (const [path, draft] of workDrafts) if (!workDirty(path) && !draft.saving) workDrafts.delete(path);
  work.tabs = [];
  work.active = -1;
  work.changeReply = null;
  work.search = "";
  work.searchRows = [];
  work.searchStatus = "";
  workTerminalCancel();
  work.terminalText = "";
  work.terminalDir = "";
  work.terminalHistory = [];
  work.terminalHistoryAt = 0;
  work.terminalDraft = "";
  const input = /** @type {HTMLInputElement|null} */ ($("#workCommand input"));
  if (input) input.value = "";
}
// 仅展开时读取这一层；换根后迟到的结果不再生效。
async function workLoadBranch(path, animate = false) {
  // 刷新时保留上一趟成功的目录快照，直到新结果到齐，避免切面或工具刷新时文件行突然消失。
  const previous = work.branches.get(path),
    viewing = animate && work.mode === "list" && workViewingTarget(),
    request = { loading: true, entries: [], dirs: [], truncated: false, error: "", ready: false };
  if (previous?.ready) {
    request.entries = previous.entries;
    request.dirs = previous.dirs;
    request.truncated = previous.truncated;
    request.ready = true;
  }
  work.branches.set(path, request);
  if (animate) workPaintBranch(path);
  else workPaint();
  try {
    const data = await bridge("/api/archive/list", { root: path, scratch: false, depth: 1, workspace: true }, AbortSignal.timeout(8000));
    if (work.branches.get(path) !== request) return;
    Object.assign(request, { loading: false, entries: data.entries || [], dirs: data.dirs || [], truncated: !!data.truncated });
    request.ready = true;
  } catch (error) {
    if (work.branches.get(path) !== request) return;
    request.loading = false;
    request.ready = false;
    request.entries = [];
    request.dirs = [];
    request.truncated = false;
    request.error = errorDetail(error, 160);
  }
  if (animate && !previous?.ready && work.open && work.mode === "list" && work.expanded.has(path)) workPaintBranch(path);
  else workPaint();
  if (work.creating?.dir === path) workFocusRename();
  if (viewing && workPathKey(parentDir(viewing.own)) === workPathKey(path))
    await workRefreshDiskPreview(viewing, () => work.mode === "list" && work.branches.get(path) === request);
}
// 仅点开的这一夹开合；后台刷新仍直接画，不让整棵树跟着动。
function workPaintBranch(path) {
  const find = () => $(`#workStrips [data-work-branch="${CSS.escape(path)}"]`),
    before = find(),
    row = before?.querySelector(".work-row"),
    focused = row && document.activeElement === row,
    expanded = row?.getAttribute("aria-expanded");
  morphHeight(before, workPaint, 300, find);
  const next = find()?.querySelector(".work-row");
  if (focused) next?.focus({ preventScroll: true });
  if (!inkMotionOff() && next && expanded !== next.getAttribute("aria-expanded")) {
    const arrow = next.querySelector(".work-chevron"),
      open = next.getAttribute("aria-expanded") === "true";
    arrow?.animate([{ transform: `rotate(${open ? 0 : 90}deg)` }, { transform: `rotate(${open ? 90 : 0}deg)` }], {
      duration: 160,
      easing: "ease"
    });
  }
}
function workToggleDir(path) {
  if (work.expanded.delete(path)) return workPaintBranch(path);
  work.expanded.add(path);
  void workLoadBranch(path, true);
}
function workCancelSearch() {
  work.searchController?.abort();
  work.searchController = null;
}
async function workSearch(query) {
  const rev = ++work.rev,
    root = work.root,
    scope = work.searchDir || ".";
  workCancelSearch();
  work.search = String(query || "").trim();
  work.searchRows = [];
  work.searchStatus = work.search ? t("正在翻…") : "";
  workPaint();
  if (!work.search || !root) return;
  const controller = (work.searchController = new AbortController());
  try {
    const data = await bridge(
      "/api/work/search",
      { workdir: root, path: scope, query: work.search, literal: true, limit: 200 },
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
    );
    if (rev !== work.rev || work.mode !== "search") return;
    work.searchRows = (data.matches || []).map(hit => {
      // 桥接回包里的路径一律相对工作区根（与工具那边的约定同一个），作用域只决定在哪里搜：
      // 再往搜索子目录上接一次会拼成 子目录/子目录/文件，点开就找不到。
      const rel = slashed(hit.file);
      const path = /^(?:[a-z]:\/|\/)/i.test(rel) ? rel : joinFile(root, rel);
      return { dir: false, name: rel.split("/").pop() || rel, path, where: parentDir(rel), note: String(hit.line) + ": " + hit.text };
    });
    const limited = data.truncated || data.skipped?.length || data.large || data.unread;
    work.searchStatus = limited ? t("搜索范围有限") : work.searchRows.length ? "" : t("没有匹配内容");
  } catch (error) {
    if (rev !== work.rev) return;
    work.searchStatus = t`目录不可用：${errorDetail(error, 160)}`;
  } finally {
    if (work.searchController === controller) work.searchController = null;
  }
  workPaint();
}

// 换根或换面时，旧列表不可拿新根拼路径；在发出新请求前就使旧请求失效。
function workResetRows() {
  ++work.rev;
  workCancelSearch();
  work.entries = [];
  work.dirs = [];
  work.changeEntries.clear();
  work.changeFiles = [];
  work.full = false;
  work.truncated = false;
  work.error = "";
}
// 撤 diff 页签时，从当前那张出发找「最近要留下的」：先往后找，再往前找——不拿撤除前的数字下标套过滤后的新数组
function nearestKeptTab(tabs, at) {
  for (let i = at + 1; i < tabs.length; i++) if (!tabs[i].diff) return tabs[i];
  for (let i = at - 1; i >= 0; i--) if (!tabs[i].diff) return tabs[i];
  return null;
}
// 新答开始就撤去旧答的 diff 页签和列表，不动普通文件页签。
function workSyncChangeReply() {
  const id = latestChangeReply(currentConversation())?.id || null;
  if (work.changeReply === id) return false;
  work.changeReply = id;
  const active = work.tabs[work.active],
    activeAt = work.active,
    wasDiff = !!active?.diff,
    nearest = wasDiff ? nearestKeptTab(work.tabs, activeAt) : null;
  if (wasDiff) workCloseViewer();
  work.tabs = work.tabs.filter(tab => !tab.diff);
  work.active = wasDiff ? (nearest ? work.tabs.indexOf(nearest) : -1) : active ? work.tabs.indexOf(active) : -1;
  if (work.mode === "changes") workResetRows();
  // 撤掉的正是眼下这张 diff、后面还有页签：接着打开最近的一张，别把内容区留成空白。
  // 放到这一帧的活干完再做：调用方随后还要画页签、刷新列表，先让它们把位置摆好。
  if (wasDiff && work.active >= 0) {
    const next = work.tabs[work.active];
    setTimeout(() => {
      if (!work.open || work.tabs[work.active] !== next || next.diff) return;
      const viewing = workViewingTarget();
      if (viewing.same && viewing.tab === next) return;
      workActivate(work.active);
    }, 0);
  }
  return true;
}
/** 按序列化后的节点签就地对齐改动块：未变的那几步不动，选区、折叠与横向滚动都留着。 @param {Element} diffRoot @param {Element} nextRoot */
function syncDiffChildren(diffRoot, nextRoot) {
  const pool = new Map();
  for (const el of diffRoot.children) {
    const anyEl = /** @type {any} */ (el);
    const sig = anyEl._diffSig ?? (anyEl._diffSig = el.outerHTML);
    let bucket = pool.get(sig);
    if (!bucket) pool.set(sig, (bucket = []));
    bucket.push(el);
  }
  const desired = Array.from(nextRoot.children, next => {
    const anyNext = /** @type {any} */ (next),
      sig = (anyNext._diffSig = next.outerHTML);
    return pool.get(sig)?.shift() || next;
  });
  // 先撤不再需要的块（例如缺件提示），免得游标卡在旧块上，把不必挪的后续节点挨个搬动、丢掉选区。
  for (const bucket of pool.values()) for (const stale of bucket) stale.remove();
  let cursor = diffRoot.firstElementChild;
  for (const el of desired) {
    if (el === cursor) cursor = cursor.nextElementSibling;
    else diffRoot.insertBefore(el, cursor);
  }
}
// 同一答再次改了同一件：列表刷新时，正显示着的那份 diff 也换到新的一笔；没变的整块跳过、新添的接在后面，不闪也不丢选区。
function workPaintOpenDiff() {
  const tab = work.tabs[work.active];
  if (!tab?.diff || !work.open || !stageShown()) return;
  const stage = $("#fileViewerStage"),
    message = latestChangeReply(currentConversation());
  if (!message || !stage?.querySelector(".change-diff")) return;
  const html = workDiffHtml(message, tab.path);
  if (stage._workDiffHtml === html) return;
  const scrollTop = stage.scrollTop,
    scrollLeft = stage.scrollLeft,
    diffRoot = stage.querySelector(".change-diff");
  if (canSyncDom(stage) && canSyncDom(diffRoot) && diffRoot.parentElement === stage) {
    const nextRoot = elementFrom(html);
    if (nextRoot?.classList?.contains("change-diff")) {
      syncDiffChildren(diffRoot, nextRoot);
      stage._workDiffHtml = html;
      stage.scrollTop = scrollTop;
      if (typeof scrollLeft === "number") stage.scrollLeft = scrollLeft;
      return;
    }
  }
  stage._workDiffHtml = html;
  stage.innerHTML = html;
  stage.scrollTop = scrollTop;
  if (typeof scrollLeft === "number") stage.scrollLeft = scrollLeft;
}
// 版本跟着预览，不跟目录快照走。草稿、借看的文件、diff 页签以及已删的文件都不动。
async function workRefreshDiskPreview(viewing, current, manual = false) {
  const { tab, own, revision } = viewing,
    mode = work.mode;
  if (!viewing.same || !relInside(work.root, own)) return;
  const same = () =>
    current() &&
    work.open &&
    work.mode === mode &&
    revision === viewerRevision &&
    work.tabs[work.active] === tab &&
    slashed(tab.path) === own &&
    workViewingTarget().same &&
    !workDrafts.has(own);
  if (!same()) return;
  if (viewerPendingLoad?.revision === revision) {
    await viewerPendingLoad.settled;
    if (!same()) return;
  }
  const version = viewerDiskVersion;
  if (version?.revision !== revision || (mode !== "list" && !version.liveHtml)) return;
  const latest = await stampOf(localFileUrl(own));
  if (!latest || !same()) return;
  if (version.liveHtml) {
    // 后台只提示，不丢掉表单等交互状态；人主动刷新时也可重载相对资源，不拿它们作变化判据。
    if (manual) void workActivate(work.active);
    else if (version.stamp && latest !== version.stamp) {
      const hint = $("#fileViewerNote");
      if (hint) hint.textContent = t("磁盘上的网页已更新；刷新目录可重载");
    }
  } else if (latest !== version.stamp) void workActivate(work.active);
}
// 一层只要一层（depth: 1）；改动直接查这一答碰过的件。
async function workRefresh(manual = false) {
  workSyncChangeReply();
  if (work.mode === "search") return;
  if (!work.root && work.mode !== "changes") return;
  const rev = ++work.rev,
    // 锁定刷新发起时正在看的那一代，不能把随后打开的预览当成刷新目标。
    viewing = workViewingTarget();
  try {
    if (work.mode === "changes") {
      const files = workChangedFiles(),
        entries = new Map();
      // 每批只过桥一次；相对路不猜落点，读不了或没回的件不作缺件。
      for (let i = 0; i < files.length; i += 16) {
        const paths = files
          .slice(i, i + 16)
          .filter(file => changeAbsPath(file.path, ""))
          .map(file => file.path);
        if (!paths.length) continue;
        const result = await bridge("/api/archive/stat", { paths }, AbortSignal.timeout(8000)).catch(() => null);
        if (rev !== work.rev) return;
        paths.forEach((path, j) => {
          const entry = result?.entries?.[j];
          entries.set(path, entry?.kind === "unreadable" ? null : entry || null);
        });
      }
      if (rev !== work.rev) return;
      work.changeEntries = entries;
      work.changeFiles = files;
      work.full = true;
      work.error = "";
    } else {
      const data = await bridge(
        "/api/archive/list",
        { root: work.root, scratch: false, depth: 1, workspace: true },
        AbortSignal.timeout(8000)
      );
      if (rev !== work.rev) return;
      work.entries = data.entries || [];
      work.dirs = data.dirs || [];
      work.truncated = !!data.truncated;
      work.full = true;
      work.error = "";
    }
  } catch (error) {
    if (rev !== work.rev) return;
    work.entries = [];
    work.dirs = [];
    work.full = false;
    work.truncated = false;
    work.error = errorDetail(error, 160);
  }
  workPaint();
  workPaintOpenDiff();
  const checking = workRefreshDiskPreview(viewing, () => rev === work.rev, manual);
  if (work.mode === "list" && rev === work.rev) {
    const paths = [...work.expanded].filter(path => {
      for (let parent = parentDir(path); parent && parent !== work.root; parent = parentDir(parent)) {
        if (!work.expanded.has(parent)) return false;
        if (parentDir(parent) === parent) return false;
      }
      return true;
    });
    for (let i = 0; i < paths.length && rev === work.rev; i += 4)
      await Promise.all(paths.slice(i, i + 4).map(path => workLoadBranch(path)));
  }
  await checking;
}
// 工具完成是现成的刷新信号：合并短时间内的通知，不起轮询，也不扫未打开的工作区。
let workRefreshTimer = 0;
/** @param {Conversation} conversation */
function workQueueRefresh(conversation) {
  if (!work.open || !stageShown() || currentConversation()?.id !== conversation.id) return;
  if (workRefreshTimer) clearTimeout(workRefreshTimer);
  workRefreshTimer = setTimeout(() => {
    workRefreshTimer = 0;
    if (work.open && stageShown() && currentConversation()?.id === conversation.id) void workRefresh();
  }, 150);
}
/** @param {Conversation} conversation @param {Step[]} steps */
function workRefreshAfterTools(conversation, steps) {
  if (steps.some(step => step.status === "done" && !step.readOnly && (step.change || TOOLS.get(step.name)?.writes)))
    workQueueRefresh(conversation);
}
