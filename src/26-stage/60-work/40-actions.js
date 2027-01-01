// 言 · 工作区 · 交互与终端：页签动作、新建/改名/删改重基准、右键菜单、终端与事件绑定
// 切走再切回也算导航，不能只凭回包时恰好还在原签就摊开对照。
let workTabNavigation = 0;
function workActivate(index, trigger = null, line = 0) {
  const tab = work.tabs[index];
  if (!tab || !work.open) return;
  if (tab !== work.tabs[work.active]) workTabNavigation++;
  workRememberPosition();
  work.active = index;
  if (line && ["html", "markdown"].includes(fileKind(tab.path).view)) tab.raw = true;
  workPaint();
  if (tab.diff) {
    const message = latestChangeReply(currentConversation());
    if (!message) return;
    const html = workDiffHtml(message, tab.path);
    showInFileViewer(t`${tab.path} · 这一答的改动`, html, trigger, t("览"), "stage");
    Object.assign($("#fileViewerStage"), {
      _workDiffTab: tab,
      scrollTop: tab.diffPosition?.top || 0,
      scrollLeft: tab.diffPosition?.left || 0
    });
    $("#fileViewerStage")._workDiffHtml = html;
  } else if (workDrafts.has(tab.path)) {
    workRenderEditor(tab, trigger);
    if (line) workSelectLine(line);
  } else {
    // 刷新可能让同一张签读到另一份同名文件；重读也要换代。
    const opening = {};
    workOpened.set(tab, opening);
    return openFileViewer({ file: tab.path }, "", trigger, "stage", tab.raw).then(ok => {
      if (ok && work.open && work.tabs[work.active] === tab && workOpened.get(tab) === opening && workViewingTarget().same) {
        workRestorePosition(workPositions.get(tab.path));
        if (line) workSelectLine(line);
      }
    });
  }
}
// 单击只占一张临时页签；双击固定后，才为下一次查看留出新的临时页签。
function workOpenPath(path, trigger = null, pin = false, diff = work.mode === "changes", line = 0) {
  if (!work.open || !path) return;
  const key = workPathKey(path);
  let index = work.tabs.findIndex(tab => tab.diff === diff && workPathKey(tab.path) === key);
  if (index < 0) {
    // 单击换文件只占那一张临时签，但绝不顶掉一份没存的稿：带着朱点的那张留着，另开一张（稿在，朱点就在，不必弹窗）
    index = pin ? -1 : work.tabs.findIndex(tab => !tab.pinned && (tab.diff || !workDirty(tab.path)));
    const tab = { path, diff, raw: false, pinned: pin || (!diff && workDrafts.has(path)) };
    if (index < 0) {
      index = work.tabs.length;
      work.tabs.push(tab);
    } else work.tabs[index] = tab;
  } else if (pin) {
    work.tabs[index].pinned = true;
    if (index === work.active) return workPaint();
  }
  return workActivate(index, trigger, line);
}
function workPinTab(index) {
  const tab = work.tabs[index];
  if (!tab || tab.pinned) return;
  tab.pinned = true;
  workPaint();
}
function workCloseTab(index) {
  const tab = work.tabs[index];
  if (tab) return workCloseTabs([tab]);
}
// 认开菜单时的签，不按会移动的下标关。遇到未存稿才停下来问，连续的净签只重画、换预览一次。
/** @param {typeof work.tabs} tabs @param {typeof work.tabs[number] | null} keep */
async function workCloseTabs(tabs, keep = null) {
  const closing = new Set();
  function flush() {
    if (!closing.size) return;
    const gone = workTabsAfterRemoval(work.tabs, work.active, tab => closing.has(tab));
    closing.clear();
    work.tabs = gone.tabs;
    work.active = gone.removed ? -1 : gone.index;
    if (gone.removed && gone.index >= 0) return void workActivate(gone.index);
    if (!work.tabs.length) workCloseViewer();
    workPaint();
  }
  const live = tab => work.open && work.tabs.includes(tab) && (!keep || work.tabs.includes(keep));
  for (const tab of tabs) {
    if (tab === keep || !live(tab)) break;
    const path = tab.path,
      draft = tab.diff ? null : workDrafts.get(path);
    if (draft?.saving) break;
    if (draft && workDirty(path)) {
      flush();
      const text = draft.text;
      if (!(await workLeaveDraft(tab))) return;
      if (!live(tab) || tab.path !== path || workDrafts.get(path) !== draft || draft.saving || draft.text !== text) return;
    }
    if (draft) workDrafts.delete(path);
    closing.add(tab);
  }
  flush();
}
function workSwitch(mode) {
  if (work.mode === mode && !work.collapsed) {
    work.collapsed = true;
    return workPaint();
  }
  // 同一种面折叠后再展开：只把这一面露出来并交回焦点，输入框里没提交的字与已经搜过的那一轮都照旧。
  const same = work.mode === mode;
  work.collapsed = false;
  if (!same) {
    work.mode = mode;
    if (mode === "search") work.searchDir = "";
    workResetRows();
  }
  workPaint();
  if (mode === "search") {
    const input = /** @type {HTMLInputElement} */ ($("#workFind input"));
    if (!same) {
      input.value = work.search;
      if (work.search) void workSearch(work.search);
    }
    input.focus();
  } else if (!same) return workRefresh();
}
function workFocusRename(selectBase = false) {
  const input = /** @type {HTMLInputElement|null} */ ($("#workStrips .work-rename"));
  if (!input) return;
  if (document.activeElement !== input) input.focus({ preventScroll: true });
  const v = input.value;
  if (selectBase) {
    const dot = v.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : v.length);
  } else input.setSelectionRange(0, v.length);
}
function workTargetCreateDir() {
  if (!work.root) return "";
  const row = document.activeElement?.closest?.("#workStrips .work-row");
  if (row?.dataset.workDir) return row.dataset.workDir;
  if (row?.dataset.workFile) return parentDir(row.dataset.workFile) || work.root;
  return work.root;
}
// 作废手上这一趟「新建 / 改名」：在飞那一次的回执从此不再管标记，标记归零。
// 只把标记清掉了、号却不作废的话，先前那一趟迟到的回执回来仍以为自己是当前这一趟，
// 会把后来这一趟刚立起的标记也清掉——输入框失焦或再按一次回车就重复发一遍。
function workDropInlineTicket() {
  work.inlineTicket++;
  work.renameSaving = false;
}
function workStartCreate(dir, kind) {
  if (work.mode !== "list" || !work.root) return;
  const targetDir = dir || workTargetCreateDir();
  if (!targetDir) return;
  work.collapsed = false;
  work.renaming = "";
  workDropInlineTicket();
  work.creating = { dir: targetDir, kind };
  if (targetDir !== work.root && !work.expanded.has(targetDir)) {
    work.expanded.add(targetDir);
    void workLoadBranch(targetDir, true);
    return;
  }
  workPaint();
  workFocusRename(false);
}
function workStartRename(path) {
  if (work.mode !== "list" || !work.root || !path || path === work.root) return;
  work.creating = null;
  workDropInlineTicket();
  work.renaming = path;
  workPaint();
  const el = document.querySelector(`#workStrips .work-row[data-work-file="${CSS.escape(path)}"]`);
  workFocusRename(!!el);
}
function workCancelInline(restoreFocusPath = "") {
  if (!work.creating && !work.renaming) return;
  const back = restoreFocusPath || work.renaming;
  work.creating = null;
  work.renaming = "";
  workDropInlineTicket();
  workPaint();
  if (back) {
    const row =
      document.querySelector(`#workStrips .work-row[data-work-file="${CSS.escape(back)}"]`) ||
      document.querySelector(`#workStrips .work-row[data-work-dir="${CSS.escape(back)}"]`);
    row?.focus({ preventScroll: true });
  }
}
function workPathMatchesPrefix(path, target, isDir) {
  return path === target || (isDir && path.startsWith(target + "/"));
}
// 改名/挪动的回包给的是相对发请求时那个根的路径（与卷宗、检索同一个口径），不能当绝对路径直接当新名字用；
// 已经绝对的照用，空或解不出才按原名拼
function workMovedPath(root, path, fallback, name) {
  const rel = slashed(String(path || ""));
  if (!rel) return joinFile(fallback, name);
  return /^(?:[a-z]:|\/)/i.test(rel) ? rel : joinFile(root, rel);
}
function workMoveSwap(path, from, to, isDir) {
  const oldKey = workPathKey(from),
    key = workPathKey(path);
  if (key === oldKey) return to;
  if (!isDir || !key.startsWith(oldKey + "/")) return path;
  return joinFile(to, workParts(workCleanDir(path)).slice(workParts(oldKey).length).join("/"));
}
function workMoveMatches(path, target, isDir) {
  return workPathMatchesPrefix(workPathKey(path), workPathKey(target), isDir);
}
function workMovePending(path, isDir = false) {
  return [...workMoves].some(move => {
    if (move.rootRev !== work.rootRev && ![...move.drafts].some(([key, draft]) => workDrafts.get(key) === draft)) return false;
    return [move.from, move.to].some(target => workMoveMatches(path, target, move.isDir) || (isDir && workMoveMatches(target, path, true)));
  });
}
function workCaptureMove(from, to, isDir) {
  const matches = path => workMoveMatches(path, from, isDir),
    drafts = new Map([...workDrafts].filter(([path]) => matches(path)));
  if (workMovePending(from, isDir) || workMovePending(to, isDir)) return null;
  // 目的处已有留存稿，或源稿正在保存，都不能贸然改名覆盖。
  if ([...workDrafts].some(([path, draft]) => draft.saving && (matches(path) || workMoveMatches(path, to, isDir)))) return null;
  if ([...workDrafts].some(([path, draft]) => workMoveMatches(path, to, isDir) && drafts.get(path) !== draft)) return null;
  const receipt = {
    from,
    to,
    isDir,
    rootRev: work.rootRev,
    drafts,
    tabs: new Map(work.tabs.filter(tab => matches(tab.path)).map(tab => [tab, { path: tab.path, opened: workOpened.get(tab) }])),
    positions: new Map([...workPositions].filter(([path]) => matches(path))),
    textFiles: new Set([...workTextFiles].filter(matches)),
    expanded: new Set([...work.expanded].filter(matches)),
    branches: new Map([...work.branches].filter(([path]) => matches(path))),
    terminalDir: work.terminalDir,
    viewer: viewerSource,
    revision: viewerRevision
  };
  workMoves.add(receipt);
  return receipt;
}
function workRebasePath(receipt, newPath) {
  const { from, isDir, rootRev } = receipt,
    swap = path => workMoveSwap(path, from, newPath, isDir),
    movedDrafts = new Set();
  // 换根只让旧回执不能改眼前视图；磁盘上的改名仍属于原来那份未存的稿。
  for (const [key, draft] of receipt.drafts) {
    if (workDrafts.get(key) !== draft) continue;
    const next = swap(key);
    if (next !== key) {
      if (workDrafts.has(next) && workDrafts.get(next) !== draft) continue;
      workDrafts.delete(key);
      workDrafts.set(next, draft);
    }
    if (draft.scope) draft.scope.path = swap(draft.scope.path);
    movedDrafts.add(draft);
  }
  if (work.rootRev !== rootRev) return;
  // 同一张签重读过、没有原稿归属时，不拿旧路径回执冒充新文件。
  const renewed = new Set();
  for (const [tab, before] of receipt.tabs) {
    if (!work.tabs.includes(tab) || tab.path !== before.path) continue;
    const previousDraft = receipt.drafts.get(before.path);
    if (previousDraft ? !movedDrafts.has(previousDraft) : workOpened.get(tab) !== before.opened || workDrafts.has(before.path)) {
      renewed.add(workPathKey(before.path));
      continue;
    }
    const next = swap(tab.path);
    const duplicate = work.tabs.find(other => other !== tab && other.diff === tab.diff && workPathKey(other.path) === workPathKey(next));
    if (duplicate) {
      duplicate.pinned ||= tab.pinned;
      const active = work.tabs[work.active];
      work.tabs.splice(work.tabs.indexOf(tab), 1);
      work.active = work.tabs.indexOf(active === tab ? duplicate : active);
    } else tab.path = next;
  }
  const migrate = (current, captured) => {
    for (const [key, value] of captured) {
      if (current.get(key) !== value || renewed.has(workPathKey(key))) continue;
      const next = swap(key);
      if (next !== key && !current.has(next)) {
        current.delete(key);
        current.set(next, value);
      }
    }
  };
  migrate(workPositions, receipt.positions);
  migrate(work.branches, receipt.branches);
  for (const [current, captured] of [
    [workTextFiles, receipt.textFiles],
    [work.expanded, receipt.expanded]
  ]) {
    for (const path of captured)
      if (current.has(path) && !workDrafts.has(path) && !renewed.has(workPathKey(path))) {
        const next = swap(path);
        if (next !== path) {
          current.delete(path);
          current.add(next);
        }
      }
  }
  if (work.terminalDir === receipt.terminalDir && work.terminalDir) work.terminalDir = swap(work.terminalDir);
  if (viewerSource === receipt.viewer && viewerRevision === receipt.revision && viewerSource?.file) {
    const file = swap(viewerSource.file);
    if (file !== viewerSource.file) viewerSource = { ...viewerSource, file };
  }
}
// 桥接回来时，手上这一次新建还能不能接着做：根代次、根与那一次新建本身都还是原来的
function workCreationStillCurrent(creating, scope, rootRev) {
  return work.creating === creating && work.root === scope && work.rootRev === rootRev;
}
async function workCommitInline() {
  if (work.renameSaving || (!work.creating && !work.renaming)) return;
  // 这一趟自己的号：回执回来只认它，别把后来那一趟的标记一起清了
  const ticket = ++work.inlineTicket,
    ownsInline = () => work.inlineTicket === ticket;
  const input = /** @type {HTMLInputElement|null} */ ($("#workStrips .work-rename")),
    creating = work.creating,
    renaming = work.renaming,
    newFile = creating?.kind === "file",
    value = input?.value.trim() || "",
    rawName = newFile ? value.replace(/\\/g, "/") : value;
  if (!rawName) return workCancelInline();
  // 只给新建文件拆层，先验原段，不能把空段、上级目录等折叠掉。
  const invalid = newFile
    ? rawName.split("/").some(part => !part || part !== part.trim() || /[:\0]|\.$/.test(part))
    : rawName === "." || rawName === ".." || /[\\/\0]/.test(rawName);
  if (invalid) {
    toast(newFile ? t("请填写文件名或有效的相对路径") : t("名称不能包含斜杠或空字符"));
    workFocusRename(false);
    return;
  }
  if (renaming) {
    const oldName = renaming.split("/").pop() || "";
    if (rawName === oldName) return workCancelInline(renaming);
    const isDir = !!document.querySelector(`#workStrips .work-row.renaming[data-work-dir]`);
    work.renameSaving = true;
    const scope = work.root,
      rootRev = work.rootRev,
      receipt = workCaptureMove(renaming, joinFile(parentDir(renaming) || scope, rawName), isDir);
    if (!receipt) {
      work.renameSaving = false;
      toast(t("路径有未结清的编辑或改名，请先处理"));
      return;
    }
    try {
      const res = await bridge(
        "/api/archive/move",
        { root: scope, path: renaming, name: rawName, workspace: true },
        AbortSignal.timeout(8000)
      );
      // 先结清原来那份稿的路径；换过根后，旧回执不能重键新页签或清新输入。
      const nextPath = workMovedPath(scope, res.path, parentDir(renaming) || scope, rawName);
      workRebasePath(receipt, nextPath);
      if (work.rootRev !== rootRev) return;
      // 同根的旧操作仍要同步已经落盘的改名；输入与焦点只由当前那一趟收尾。
      if (ownsInline()) work.renaming = "";
      await workRefresh();
      if (work.rootRev !== rootRev || !ownsInline()) return;
      const active = work.tabs[work.active];
      if (active && workPathMatchesPrefix(active.path, nextPath, isDir)) workActivate(work.active);
      else workPaintTabs();
    } catch (error) {
      if (work.rootRev !== rootRev || !ownsInline()) return;
      toast(t`重命名失败：${errorDetail(error, 120)}`);
      workFocusRename(!isDir);
    } finally {
      workMoves.delete(receipt);
      if (ownsInline()) work.renameSaving = false;
    }
    return;
  }
  if (!creating) return;
  if (workMovePending(joinFile(creating.dir, rawName), creating.kind === "dir")) return toast(t("路径正在改名，请稍候"));
  // 建件要跨一趟桥接往返：回来时根可能已经换了（在 A 新建、没等回话就切到 B）。
  // 根代次、根与手上这次新建三者都对上，才接着做；清理也只清本次这一次
  const scope = work.root,
    rootRev = work.rootRev;
  work.renameSaving = true;
  try {
    if (creating.kind === "dir") {
      const dirRel = relInside(scope, creating.dir);
      await bridge(
        "/api/archive/mkdir",
        { root: scope, ...(dirRel ? { dir: dirRel } : {}), name: rawName, workspace: true, exact: true },
        AbortSignal.timeout(8000)
      );
      if (!workCreationStillCurrent(creating, scope, rootRev)) return;
      const nextDir = joinFile(creating.dir, rawName);
      work.creating = null;
      work.expanded.add(nextDir);
      await workRefresh();
      if (work.rootRev !== rootRev || !ownsInline()) return;
      const row = document.querySelector(`#workStrips .work-row[data-work-dir="${CSS.escape(nextDir)}"]`);
      row?.focus({ preventScroll: true });
    } else {
      const rel = relInside(scope, joinFile(creating.dir, rawName));
      if (!rel) throw Error(t("请填写文件名或有效的相对路径"));
      const res = await bridge(
        "/api/work/write",
        { workdir: scope, path: rel, content: "", create: true, workspace: true },
        AbortSignal.timeout(8000)
      );
      if (!workCreationStillCurrent(creating, scope, rootRev)) return;
      const nextFile = joinFile(scope, res.path || rel);
      work.creating = null;
      // 刷新只读已展开的层；把通往新文件的每一层交给同一趟刷新。
      for (let dir = parentDir(nextFile); dir && dir !== scope; dir = parentDir(dir)) work.expanded.add(dir);
      await workRefresh();
      if (work.rootRev !== rootRev || !ownsInline()) return;
      workOpenPath(nextFile, null, true, false);
      document.querySelector(`#workStrips [data-work-file="${CSS.escape(nextFile)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  } catch (error) {
    if (work.rootRev !== rootRev || !ownsInline()) return;
    toast(t`创建失败：${errorDetail(error, 120)}`);
    workFocusRename(false);
  } finally {
    if (ownsInline()) work.renameSaving = false;
  }
}
// 删掉若干页签之后：留下的是哪些、当前那张还在不在、新下标是哪一张。
// 按对象数「它前面还留着几张」，不拿旧下标与逐渐变短的新数组比——那样前面删掉第二张时会漏减一次
function workTabsAfterRemoval(tabs, active, removed) {
  const kept = [];
  let before = 0;
  for (let i = 0; i < tabs.length; i++) {
    if (removed(tabs[i])) continue;
    if (i < active) before++;
    kept.push(tabs[i]);
  }
  const current = tabs[active];
  return {
    tabs: kept,
    removed: !!current && removed(current),
    // 当前那张被删了就落到接替它的那一张（后面没有就退到最后一张）；本来就没有当前签的仍没有
    index: !kept.length || active < 0 ? -1 : Math.min(before, kept.length - 1)
  };
}
async function workDeletePath(targetPath, isDir) {
  if (!work.root || !targetPath || targetPath === work.root) return;
  const scope = work.root,
    rootRev = work.rootRev,
    matches = path => workMoveMatches(path, targetPath, isDir),
    name = targetPath.split("/").pop() || targetPath,
    dirtyAffected = [...workDrafts.keys()].some(path => matches(path) && workDirty(path)),
    baseBody = isDir ? t("将一并删除其中的全部文件，且无法恢复。") : t("删除后将从磁盘移除，无法恢复。"),
    ok = await askConfirm({
      title: isDir ? t`删除文件夹「${name}」？` : t`删除文件「${name}」？`,
      body: dirtyAffected ? baseBody + "\n" + t("包含尚未保存的修改。") : baseBody,
      ok: t("删除")
    });
  if (!ok || work.rootRev !== rootRev || work.root !== scope) return;
  // 删除回执只清这一次确认时已有的对象。同名文件可能已被另一个程序重建，
  // 人也可能在回执抵达前重新打开并打了字。不能按路径把后来产生的稿一并删掉。
  const drafts = [...workDrafts.entries()]
      .filter(([path]) => matches(path))
      .map(([path, draft]) => ({ path, draft, text: draft.text, sig: draft.sig })),
    tabs = new Set(work.tabs.filter(tab => matches(tab.path)));
  try {
    await bridge("/api/archive/remove", { root: scope, path: targetPath, kind: isDir ? "dir" : "file" }, AbortSignal.timeout(8000));
    // 工作根换过了（即使换回来）：旧回执不该撤新工作区里重新打开的稿、页签或树。
    if (work.rootRev !== rootRev || work.root !== scope) return;
    for (const { path, draft, text, sig } of drafts) {
      if (workDrafts.get(path) === draft && draft.text === text && draft.sig === sig) workDrafts.delete(path);
    }
    if (isDir) {
      for (const path of [...work.expanded]) if (workMoveMatches(path, targetPath, true)) work.expanded.delete(path);
      for (const path of [...work.branches.keys()]) if (workMoveMatches(path, targetPath, true)) work.branches.delete(path);
      if (work.terminalDir && workMoveMatches(work.terminalDir, targetPath, true)) work.terminalDir = "";
    }
    const gone = workTabsAfterRemoval(work.tabs, work.active, tab => tabs.has(tab) && matches(tab.path) && !workDrafts.has(tab.path)),
      activeRemoved = gone.removed;
    work.tabs = gone.tabs;
    work.active = gone.index;
    if (!work.tabs.length) workCloseViewer();
    await workRefresh();
    if (activeRemoved && work.active >= 0) workActivate(work.active);
  } catch (error) {
    if (work.rootRev !== rootRev || work.root !== scope) return;
    toast(t`删除失败：${errorDetail(error, 120)}`);
  }
}
// 只按人的点名找，不跟着切签卷动目录。认树里列出的原名，尤其是 Windows 的大小写。
let workTreeLookup = 0;
function workTreeItem(path) {
  const rev = work.rootRev,
    rel = relInside(work.root, workCleanDir(path));
  if (!rel || work.changeEntries.get(path)?.kind === "missing") return false;
  return {
    id: "show-in-tree",
    label: t("在目录树中显示"),
    run: () => {
      if (work.open && rev === work.rootRev) void workShowInTree(rel);
    }
  };
}
async function workShowInTree(rel) {
  const ticket = ++workTreeLookup,
    switching = work.mode !== "list" || work.collapsed ? workSwitch("list") : null,
    rev = work.rev,
    focus = document.activeElement,
    current = () =>
      ticket === workTreeLookup &&
      rev === work.rev &&
      work.open &&
      !work.collapsed &&
      work.mode === "list" &&
      document.activeElement === focus,
    missing = () => toast(t("目录树中未找到此文件"));
  if (switching) await switching;
  if (!current()) return;
  const parts = rel.split("/"),
    file = parts.pop();
  let dir = work.root,
    dirs = work.dirs;
  for (const part of parts) {
    const key = workPathKey(joinFile(dir, part)),
      entry = dirs.find(item => workPathKey(joinFile(dir, item.path)) === key);
    if (!entry) return missing();
    dir = joinFile(dir, entry.path);
    if (!work.expanded.has(dir) || !work.branches.get(dir)?.ready) {
      work.expanded.add(dir);
      await workLoadBranch(dir);
      if (!current() || !work.expanded.has(dir)) return;
    }
    dirs = work.branches.get(dir)?.dirs || [];
  }
  const key = workPathKey(joinFile(dir, file)),
    row = /** @type {HTMLElement|undefined} */ (
      [...document.querySelectorAll("#workStrips [data-work-file]")].find(el => workPathKey(el.getAttribute("data-work-file")) === key)
    );
  if (!row) return missing();
  row.classList.add("revealed");
  row.addEventListener("blur", () => row.classList.remove("revealed"), { once: true });
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest", inline: "nearest" });
}
async function workRevealPath(path) {
  if (!path) return;
  try {
    await bridge("/api/archive/open", { file: path, reveal: true }, AbortSignal.timeout(8000));
  } catch (error) {
    toast(t`打开失败：${errorDetail(error, 80)}`);
  }
}
async function workOpenNative(path) {
  if (!path) return;
  try {
    await bridge("/api/archive/open", { file: path }, AbortSignal.timeout(8000));
  } catch (error) {
    toast(t`打开失败：${errorDetail(error, 80)}`);
  }
}
function workOpenTerminalAt(dir) {
  if (!dir || !work.root) return;
  work.terminalDir = slashed(dir);
  work.terminal = true;
  workPaint();
  $("#workCommand input")?.focus();
}
function workSearchInDir(dir) {
  if (!dir || !work.root) return;
  const rel = relInside(work.root, dir) || ".";
  if (work.mode !== "search") {
    work.mode = "search";
    workResetRows();
  }
  work.collapsed = false;
  work.searchDir = rel;
  workPaint();
  const input = /** @type {HTMLInputElement|null} */ ($("#workFind input"));
  if (input) {
    input.value = work.search;
    if (work.search) void workSearch(work.search);
    input.focus();
  }
}
async function workCopyPath(text) {
  if (!text) return;
  await copyAndSay(text, { ok: t("已复制路径") });
}
function workDisplayPath(path) {
  return bootstrap.work?.platform === "win32" ? path.replace(/\//g, "\\") : path;
}
function workQuotePath(path, dir) {
  if (!path) return;
  const rel = relInside(work.root, path) || path;
  pendingQuote = {
    text: t`工作区 · ${rel}`,
    model: dir ? t`工作区目录：${path}` : t`工作区文件：${path}`
  };
  renderQuote();
  persistDraft();
  $("#chatInput")?.focus();
}
// 签名、朱点、叉与留白都指向这一张签；预览正文里的同名标记不算。
function workTabAt(target) {
  const cell = target.closest("#workTabs > .work-tab");
  if (!cell || cell.parentElement !== $("#workTabs")) return null;
  const index = Number(cell.querySelector("[data-work-tab]")?.getAttribute("data-work-tab"));
  return work.tabs[index] ? { cell, index } : null;
}
function workContextMenu(event) {
  if (!work.open) return;
  const target = /** @type {HTMLElement} */ (event.target);
  const hit = workTabAt(target);
  if (hit) {
    event.preventDefault();
    closeChipPop();
    const { cell, index } = hit,
      keep = work.tabs[index],
      others = work.tabs.filter(tab => tab !== keep),
      right = work.tabs.slice(index + 1);
    openMenu(
      cell,
      [
        workTreeItem(keep.path),
        { id: "close-others", label: t("关闭其他页签"), disabled: !others.length, run: () => void workCloseTabs(others, keep) },
        { id: "close-right", label: t("关闭右侧页签"), disabled: !right.length, run: () => void workCloseTabs(right, keep) }
      ],
      { align: "left", kind: "work-ctx", className: "stage-pop stage-ctx" }
    );
    $("#workTabs").addEventListener("scroll", closeChipPop, { once: true, passive: true });
    return;
  }
  if (work.collapsed || !work.root || !target.closest("#workStrips")) return;
  const row = /** @type {HTMLElement|null} */ (target.closest("#workStrips .work-row"));
  if (target.closest(".work-rename") || row?.classList.contains("renaming")) return;
  const dirPath = row?.dataset.workDir || "",
    filePath = row?.dataset.workFile || "";
  if (!row && work.mode !== "list") return;
  event.preventDefault();
  closeChipPop();
  let anchor = row || $("#workStrips");
  const at = $("#workCtxAt"),
    explorer = $(".work-explorer");
  if (at && explorer && (event.clientX || event.clientY)) {
    const rect = explorer.getBoundingClientRect();
    at.style.left = `${event.clientX - rect.left}px`;
    at.style.top = `${event.clientY - rect.top}px`;
    anchor = at;
  }
  const canTreeEdit = work.mode === "list";
  /** @type {(MenuItem|string|false|null|undefined)[]} */
  let items = [];
  if (dirPath) {
    const rel = relInside(work.root, dirPath) || dirPath;
    items = [
      canTreeEdit && { id: "newfile", label: t("新建文件…"), run: () => workStartCreate(dirPath, "file") },
      canTreeEdit && { id: "newdir", label: t("新建文件夹…"), run: () => workStartCreate(dirPath, "dir") },
      canTreeEdit && '<i class="stage-pop-rule"></i>',
      { id: "reveal", label: t("在文件管理器中显示"), note: "Shift+Alt+R", run: () => void workRevealPath(dirPath) },
      { id: "terminal", label: t("在终端中打开"), run: () => workOpenTerminalAt(dirPath) },
      { id: "search", label: t("在此文件夹中搜索"), run: () => workSearchInDir(dirPath) },
      '<i class="stage-pop-rule"></i>',
      { id: "copy-path", label: t("复制路径"), note: "Shift+Alt+C", run: () => void workCopyPath(workDisplayPath(dirPath)) },
      { id: "copy-rel", label: t("复制相对路径"), run: () => void workCopyPath(rel) },
      '<i class="stage-pop-rule"></i>',
      { id: "quote", label: t("引用到对话"), run: () => workQuotePath(dirPath, true) },
      canTreeEdit && '<i class="stage-pop-rule"></i>',
      canTreeEdit && { id: "rename", label: t("重命名…"), note: "F2", run: () => workStartRename(dirPath) },
      canTreeEdit && { id: "delete", label: t("删除"), note: "Del", danger: true, run: () => void workDeletePath(dirPath, true) }
    ];
  } else if (filePath) {
    const rel = relInside(work.root, filePath) || filePath,
      exists = work.mode !== "changes" || work.changeEntries.get(filePath)?.kind === "file";
    items = [
      exists && { id: "open", label: t("打开"), run: () => workOpenPath(filePath, row, true) },
      exists && { id: "native", label: t("以本机程序打开"), run: () => void workOpenNative(filePath) },
      !canTreeEdit && exists && workTreeItem(filePath),
      exists && { id: "reveal", label: t("在文件管理器中显示"), note: "Shift+Alt+R", run: () => void workRevealPath(filePath) },
      exists && { id: "terminal", label: t("在终端中打开所在目录"), run: () => workOpenTerminalAt(parentDir(filePath) || work.root) },
      exists && '<i class="stage-pop-rule"></i>',
      { id: "copy-path", label: t("复制路径"), note: "Shift+Alt+C", run: () => void workCopyPath(workDisplayPath(filePath)) },
      { id: "copy-rel", label: t("复制相对路径"), run: () => void workCopyPath(rel) },
      '<i class="stage-pop-rule"></i>',
      { id: "quote", label: t("引用到对话"), run: () => workQuotePath(filePath, false) },
      canTreeEdit && '<i class="stage-pop-rule"></i>',
      canTreeEdit && { id: "rename", label: t("重命名…"), note: "F2", run: () => workStartRename(filePath) },
      canTreeEdit && { id: "delete", label: t("删除"), note: "Del", danger: true, run: () => void workDeletePath(filePath, false) }
    ];
  } else {
    items = [
      { id: "newfile", label: t("新建文件…"), run: () => workStartCreate(work.root, "file") },
      { id: "newdir", label: t("新建文件夹…"), run: () => workStartCreate(work.root, "dir") },
      '<i class="stage-pop-rule"></i>',
      { id: "refresh", label: t("刷新目录"), run: () => void workRefresh(true) },
      { id: "reveal", label: t("在文件管理器中显示"), run: () => void workRevealPath(work.root) },
      { id: "terminal", label: t("在终端中打开"), run: () => workOpenTerminalAt(work.root) }
    ];
  }
  const pop = openMenu(anchor, items, { align: "left", kind: "work-ctx", className: "stage-pop stage-ctx" });
  if (pop) {
    if (row) row.classList.add("ctx-target");
    $("#workStrips")?.addEventListener("scroll", closeChipPop, { once: true, passive: true });
  }
}
// 终端只是用户独立的命令区；每次仍由原有 shell 执行，不假装支持 PTY。
function workTerminalCwd() {
  return work.terminalDir || work.root;
}
function workTerminalPromptText() {
  const cwd = workTerminalCwd();
  if (!cwd) return ">";
  return bootstrap.work?.platform === "win32" ? "PS " + cwd.replace(/\//g, "\\") + ">" : cwd + " $";
}
// 只把行首或栈帧中明确带行号的本地文本路径做成按钮，不探测磁盘、不接网址与共享路径。
function workTerminalLinks(text, cwd) {
  const location = /^(\s*(?:at\s+(?:[^()\r\n]*\()?)?)((?:[A-Za-z]:[\\/])?[^\s:<>"'|()?*]+):(\d+)(?::\d+)?(?=[\s:)]|$)/;
  return text
    .split("\n")
    .map(row => {
      const match = location.exec(row);
      if (!match || !Number(match[3])) return escapeHtml(row);
      const [all, prefix, file, line] = match,
        name = slashed(file),
        win = /^[a-z]:/i.test(cwd);
      if (/^\/\//.test(name) || cwd.startsWith("//") || (win ? name.startsWith("/") : /:|\\/.test(file))) return escapeHtml(row);
      const path = workCleanDir(/^(?:[a-z]:|\/)/i.test(name) ? name : joinFile(cwd, name));
      if (!["text", "markdown", "html"].includes(fileKind(path).view)) return escapeHtml(row);
      return (
        escapeHtml(prefix) +
        `<button type="button" data-run-file="${escapeHtml(path)}" data-line="${line}" title="${escapeHtml(path)}">${escapeHtml(all.slice(prefix.length))}</button>` +
        escapeHtml(row.slice(all.length))
      );
    })
    .join("\n");
}
function workSelectLine(line) {
  const stage = $("#fileViewerStage"),
    input = /** @type {HTMLTextAreaElement|null} */ (stage.querySelector("textarea.work-file-editor")),
    node = stage.querySelector(".file-viewer-code")?.firstChild,
    text = input?.value ?? node?.textContent;
  if (!text) return;
  let start = 0;
  for (let i = 1; i < line; i++) {
    start = text.indexOf("\n", start) + 1;
    if (!start) return;
  }
  const at = text.indexOf("\n", start),
    end = at < 0 ? text.length : at;
  if (input) {
    input.focus();
    input.setSelectionRange(start, end);
  } else if (node?.nodeType === Node.TEXT_NODE) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    stage.scrollTop += range.getBoundingClientRect().top - stage.getBoundingClientRect().top - stage.clientHeight / 3;
  }
}
function workRunHtml(run) {
  const action = (key, icon, label) =>
    `<button type="button" data-run-${key} title="${label}" aria-label="${label}">${brushIcon(icon)}</button>`;
  return `<details open data-run="${run.id}"><summary><span>${escapeHtml(run.prompt)} ${escapeHtml(run.command)}</span><span class="work-terminal-actions">${action("copy", "copy", t("复制输出"))}${action("fill", "back", t("填入指令"))}</span></summary><div class="work-run-text"></div><div class="work-run-status"></div></details>`;
}
function workRunClick(target) {
  const button = target.closest("button");
  if (!button) return;
  const run = work.terminalRuns.find(item => item.id === button.closest("details")?.dataset.run);
  if (!run) return;
  if (button.dataset.runFile) {
    work.terminalWide = false;
    void workOpenPath(button.dataset.runFile, button, false, false, Number(button.dataset.line));
  } else if (button.hasAttribute("data-run-copy")) void copyAndSay(run.text);
  else if (button.hasAttribute("data-run-fill") && !work.command) {
    const input = /** @type {HTMLInputElement} */ ($("#workCommand input"));
    work.terminalHistoryAt = work.terminalHistory.lastIndexOf(run.command);
    work.terminalDraft = input.value;
    input.value = run.command;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}
function workTerminalPaint() {
  $(".work-rail [data-work-terminal]").setAttribute("aria-pressed", String(work.terminal));
  const terminal = $("#workTerminal"),
    wide = work.terminal && work.terminalWide;
  terminal.classList.toggle("hidden", !work.terminal);
  terminal.inert = !work.terminal;
  $("#stageWork").classList.toggle("work-terminal-wide", wide);
  $("#workContent").inert = wide;
  $(".work-tabbar").inert = wide;
  const shell = $("#workTerminalShell");
  shell.textContent = bootstrap.work?.shell || t("终端");
  const output = $("#workTerminalOutput"),
    body = $("#workTerminalBody"),
    follow = body.scrollHeight - body.scrollTop - body.clientHeight < 32;
  syncList(
    output,
    work.terminalRuns.map(run => ({
      key: run.id,
      raw: run.text,
      sig: run.status,
      html: () => workRunHtml(run),
      paint: el => {
        el.querySelector(".work-run-text").innerHTML = workTerminalLinks(run.text, run.cwd);
        el.querySelector(".work-run-status").textContent = run.status;
        el.querySelector("[data-run-copy]").disabled = !run.text;
      }
    }))
  );
  if (follow) body.scrollTop = body.scrollHeight;
  const prompt = $("#workTerminalPrompt");
  prompt.textContent = work.command ? "…" : workTerminalPromptText();
  prompt.title = workTerminalCwd();
  const input = /** @type {HTMLInputElement} */ ($("#workCommand input"));
  input.readOnly = !!work.command;
  input.disabled = !work.root;
  $("#workCommand button").disabled = !!work.command || !work.root;
  $("[data-work-stop]").disabled = !work.command || work.command.stopping;
  $("[data-work-clear]").disabled = !work.terminalRuns.length;
  $("[data-work-terminal-wide]").setAttribute("aria-pressed", String(work.terminalWide));
}
// 清屏不终止在跑的命令，后续只补回新到的输出。整段淘汰旧记录，最后一段过长才裁头。
function workTerminalAppend(run, text) {
  const runs = work.terminalRuns;
  if (runs.at(-1) !== run) {
    run.text = "";
    runs.push(run);
  }
  run.text = (run.text + text).slice(-60000);
  let left = 60000;
  for (let i = runs.length - 1; i >= 0; i--) {
    left -= runs[i].text.length + runs[i].command.length + runs[i].prompt.length;
    if (left < 0 || runs.length - i > 100) {
      runs.splice(0, Math.min(i + 1, runs.length - 1));
      break;
    }
  }
  if (work.open && $("#workTerminal")) workTerminalPaint();
}
function workTerminalCancel() {
  const state = work.command;
  if (!state) return;
  work.command = null;
  state.controller.abort();
  if (state.job) void bridge("/api/work/check", { ...state.job, stop: true }, AbortSignal.timeout(8000)).catch(() => {});
}
function workTerminalStop() {
  const state = work.command;
  if (!state || state.stopping) return;
  state.stopping = true;
  if (!state.job) state.controller.abort();
  workTerminalPaint();
}
// 仅独立 cd 的字面目录在前端会话里延续，不模拟变量、管道、复合脚本或 shell 全局状态。
function workTerminalCd(command) {
  const match = /^(?:cd|chdir|set-location)\s+(.+)$/i.exec(command.trim());
  if (!match || (bootstrap.work?.platform !== "win32" && !/^cd\s/.test(command.trim()))) return null;
  let raw = match[1].trim();
  if (/^(['"]).*\1$/.test(raw)) raw = raw.slice(1, -1);
  else if (/\s/.test(raw)) return null;
  if (!raw || /^-/.test(raw) || /[\r\n'"`$;&|<>*?()]/.test(raw)) return null;
  if (bootstrap.work?.platform !== "win32" && raw.includes("\\")) return null;
  return raw;
}
function workTerminalRecall(direction, input) {
  const history = work.terminalHistory;
  if (!history.length) return;
  if (work.terminalHistoryAt === history.length) work.terminalDraft = input.value;
  work.terminalHistoryAt = Math.max(0, Math.min(history.length, work.terminalHistoryAt + direction));
  input.value = history[work.terminalHistoryAt] ?? work.terminalDraft;
  input.setSelectionRange(input.value.length, input.value.length);
}
async function workRunCommand(command) {
  command = command.trim();
  const cwd = workTerminalCwd();
  if (work.command || !cwd || !command) return;
  if (work.terminalHistory.at(-1) !== command) work.terminalHistory = [...work.terminalHistory, command].slice(-100);
  work.terminalHistoryAt = work.terminalHistory.length;
  work.terminalDraft = "";
  const run = { id: uid(), cwd, command, prompt: workTerminalPromptText(), text: "", status: "" },
    state = { controller: new AbortController(), job: null, stopping: false };
  work.command = state;
  const signal = state.controller.signal;
  workTerminalAppend(run, "");
  if (work.open) $("#workTerminalBody").scrollTop = $("#workTerminalBody").scrollHeight;
  try {
    const cd = workTerminalCd(command);
    if (cd !== null) {
      const result = await bridge(
        "/api/work/terminal-dir",
        { workdir: cwd, path: cd },
        AbortSignal.any([signal, AbortSignal.timeout(8000)])
      );
      if (work.command === state) work.terminalDir = slashed(result.workdir);
      return;
    }
    let result = await bridge(
      "/api/work/run",
      { workdir: cwd, command, background: true, terminal: true, sandbox: false },
      AbortSignal.any([signal, AbortSignal.timeout(8000)])
    );
    if (result.id && result.key) state.job = { id: result.id, key: result.key };
    if (work.command !== state) {
      if (state.job && result.running)
        void bridge("/api/work/check", { ...state.job, stop: true }, AbortSignal.timeout(8000)).catch(() => {});
      return;
    }
    for (;;) {
      // 桥接在终端模式交的是按到达先后合成的同一条流；stdout 为空时才退回 stderr（旧桥接）。
      workTerminalAppend(run, result.stdout || result.stderr || "");
      // 进程退了不等于输出交齐：桥接一次只交一段，还有后续就接着领（见 backgroundReport 的 more）。
      if (!result.running && !result.more) break;
      if (!state.job) throw Error(t("终端指令编号已失效"));
      result = await bridge(
        "/api/work/check",
        { ...state.job, stop: state.stopping, wait: state.stopping ? 0 : 1 },
        AbortSignal.any([signal, AbortSignal.timeout(8000)])
      );
      if (work.command !== state) return;
    }
    // 自然退出、确认停止与结果未知分开报：点停止时若进程已自己退了，回执里没有 stopped，不能一律写成「已停止」。
    const status = result.timedOut ? t("执行超时") : result.stopped ? t("已停止") : t`退出码：${result.exitCode}`;
    run.status = "[" + status + "]";
    workTerminalAppend(run, "");
  } catch (error) {
    if (work.command !== state) return;
    if (state.job) void bridge("/api/work/check", { ...state.job, stop: true }, AbortSignal.timeout(8000)).catch(() => {});
    workTerminalAppend(run, (state.stopping ? t("停止请求已发出，结果未知") : errorDetail(error, 200)) + "\n");
  } finally {
    if (work.command === state) {
      work.command = null;
      if (work.open) {
        workTerminalPaint();
        void workRefresh();
      }
    }
  }
}
function workCrumbMenu(anchor) {
  const rev = work.rootRev,
    items = workCrumbTrail().more.map(({ name, at }) => ({
      id: at,
      label: name,
      run: () => {
        if (work.open && work.mode === "list" && work.rootRev === rev) workEnterDir(at);
      }
    }));
  const pop = openMenu(anchor, items, { align: "left", kind: "work-crumbs", className: "stage-pop stage-pick stage-pick-list" });
  if (!pop) return;
  for (const button of pop.querySelectorAll("button")) button.title = button.dataset.menu;
  pop.querySelector("button")?.focus({ preventScroll: true });
}
function bindWork() {
  $("#stageWorkBtn").addEventListener("click", () => {
    if (!work.open) return workEnter();
    workLeave();
    stageWake();
  });
  const box = $("#stageWork");
  window.addEventListener("beforeunload", event => {
    if (![...workDrafts.keys()].some(workDirty)) return;
    event.preventDefault();
    event.returnValue = "";
  });
  box.addEventListener("click", event => {
    const target = /** @type {HTMLElement} */ (event.target);
    // 预览正文容器里的点击（含 Markdown/DOCX HTML）不冒泡触发工作区操作；仅放行程序画出的过期草稿对比按钮
    if (target.closest("#fileViewerStage")) {
      const stale = /** @type {HTMLElement|null} */ (target.closest("[data-work-stale]"));
      if (stale?.closest(".change-diff > .work-table-actions") && workDrafts.has(work.tabs[work.active]?.path))
        return void workStaleAction(/** @type {"edit"|"load"} */ (stale.dataset.workStale));
      return;
    }
    const newKind = /** @type {HTMLElement|null} */ (target.closest("[data-work-new]"));
    if (newKind) return workStartCreate(workTargetCreateDir(), /** @type {"file"|"dir"} */ (newKind.dataset.workNew));
    if (target.closest("[data-work-refresh]")) return void workRefresh(true);
    if (target.closest("[data-work-collapse]")) {
      work.expanded.clear();
      return workPaint();
    }
    const more = target.closest("[data-work-more]");
    if (more) {
      event.stopPropagation();
      return workCrumbMenu(more);
    }
    const mode = /** @type {HTMLElement|null} */ (target.closest("[data-work-mode]"));
    if (mode) return void workSwitch(/** @type {any} */ (mode.dataset.workMode));
    if (target.closest("[data-work-pick]")) return void workPick();
    if (target.closest("[data-work-terminal]")) {
      work.terminal = !work.terminal;
      workPaint();
      if (work.terminal) $("#workCommand input").focus();
      return;
    }
    if (target.closest("#workTerminalOutput")) return workRunClick(target);
    if (target.closest("[data-work-stop]")) return workTerminalStop();
    if (target.closest("[data-work-clear]")) {
      work.terminalRuns = [];
      return workTerminalPaint();
    }
    if (target.closest("[data-work-terminal-wide]")) {
      work.terminalWide = !work.terminalWide;
      return workTerminalPaint();
    }
    const close = /** @type {HTMLElement|null} */ (target.closest("[data-work-tab-close]"));
    if (close) return workCloseTab(Number(close.dataset.workTabClose));
    const tab = /** @type {HTMLElement|null} */ (target.closest("[data-work-tab]"));
    if (tab) return workActivate(Number(tab.dataset.workTab), tab);
    const current = target.closest("[data-work-current]");
    if (current) {
      const active = work.tabs[work.active];
      if (active?.diff && work.changeEntries.get(active.path)?.kind === "file") workOpenPath(active.path, current, false, false);
      return;
    }
    const save = /** @type {HTMLElement|null} */ (target.closest("[data-work-save]"));
    // 页签上那粒点：存的是它自家的那一份，未必是眼前这份
    if (save) return void workSaveEditor(work.tabs[Number(save.dataset.workSave)]);
    const stale = /** @type {HTMLElement|null} */ (target.closest("[data-work-stale]"));
    if (stale) return void workStaleAction(/** @type {"edit"|"load"} */ (stale.dataset.workStale));
    if (target.closest("[data-work-edit]")) return void workToggleEditor();
    const borrow = /** @type {HTMLElement|null} */ (target.closest("[data-work-edit-borrowed]"));
    if (borrow) {
      // 借看的一份：显式开成页签（固定）再进编辑；不开页签就直接编辑，稿会挂在一张不存在的页签下。
      // 回包时核对根没换过、原文件仍是当前页签：不能对新的工作区或另一份文件进编辑。
      const file = workViewingTarget().borrowed,
        rootRev = work.rootRev;
      if (file)
        void Promise.resolve(workOpenPath(file, borrow, true, false)).then(() => {
          if (!work.open || work.rootRev !== rootRev) return;
          return workToggleEditor(file);
        });
      return;
    }
    const raw = /** @type {HTMLElement|null} */ (target.closest("[data-work-raw]"));
    if (raw && work.tabs[work.active]) {
      work.tabs[work.active].raw = raw.dataset.workRaw === "true";
      return workActivate(work.active, raw);
    }
    if (target.closest(".work-rename") || target.closest(".work-row.renaming")) return;
    const dir = /** @type {HTMLElement|null} */ (target.closest("[data-work-dir]"));
    if (dir) return void (dir.closest("#workCrumbs") ? workEnterDir(dir.dataset.workDir) : workToggleDir(dir.dataset.workDir));
    const file = /** @type {HTMLElement|null} */ (target.closest("[data-work-file]"));
    if (file) return void workOpenPath(file.dataset.workFile, file, event.detail > 1);
  });
  box.addEventListener("dblclick", event => {
    const target = /** @type {HTMLElement} */ (event.target);
    if (target.closest("#fileViewerStage")) return;
    const file = /** @type {HTMLElement|null} */ (target.closest("[data-work-file]")),
      tab = /** @type {HTMLElement|null} */ (target.closest("[data-work-tab]"));
    if (file) workOpenPath(file.dataset.workFile, file, true);
    else if (tab) workPinTab(Number(tab.dataset.workTab));
  });
  box.addEventListener("pointerdown", event => {
    const target = /** @type {HTMLElement} */ (event.target);
    const vertical = target.classList.contains("work-terminal-grip");
    if ((!vertical && !target.classList.contains("work-resize")) || event.button !== 0) return;
    if (vertical && work.terminalWide) return;
    const start = vertical ? event.clientY : event.clientX,
      width = vertical ? $("#workTerminal").getBoundingClientRect().height : $(".work-explorer").getBoundingClientRect().width;
    target.setPointerCapture(event.pointerId);
    const move = e =>
      box.style.setProperty(
        vertical ? "--work-terminal-height" : "--work-tree-width",
        Math.max(112, width + (vertical ? start - e.clientY : e.clientX - start)) + "px"
      );
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("lostpointercapture", end);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("lostpointercapture", end);
    event.preventDefault();
  });
  box.addEventListener("input", event => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (input.matches("#workFind input") && !input.value.trim()) void workSearch("");
  });
  box.addEventListener("submit", event => {
    const form = /** @type {HTMLFormElement} */ (event.target);
    if (form.id !== "workFind" && form.id !== "workCommand") return;
    event.preventDefault();
    const input = form.querySelector("input");
    if (form.id === "workFind") void workSearch(input.value);
    else if (!work.command && input.value.trim()) {
      const command = input.value;
      input.value = "";
      void workRunCommand(command);
    }
  });
  // 按下中键先阻止浏览器自动滚动；在同一签上松开才关闭，不切到它。
  box.addEventListener("mousedown", event => {
    if (event.button === 1 && workTabAt(event.target)) event.preventDefault();
  });
  box.addEventListener("auxclick", event => {
    if (event.button !== 1) return;
    const hit = workTabAt(event.target);
    if (!hit) return;
    event.preventDefault();
    void workCloseTab(hit.index);
  });
  box.addEventListener("contextmenu", workContextMenu);
  box.addEventListener("focusout", event => {
    const input = /** @type {HTMLElement} */ (event.target);
    if (!input.classList.contains("work-rename") || input === workInlineRepaint || work.renameSaving) return;
    if (!work.creating && !work.renaming) return;
    void workCommitInline();
  });
  box.addEventListener("keydown", event => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (event.isComposing) return;
    if (input.classList.contains("work-rename")) {
      if (event.key === "Enter") {
        event.preventDefault();
        void workCommitInline();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        workCancelInline();
      }
      return;
    }
    const active = work.tabs[work.active];
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      event.key.toLowerCase() === "s" &&
      active &&
      !active.diff &&
      workDrafts.has(active.path) &&
      !input.matches("#workCommand input")
    ) {
      event.preventDefault();
      void workSaveEditor(active);
      return;
    }
    if (input.matches("#workCommand input")) {
      if (
        event.ctrlKey &&
        event.key.toLowerCase() === "c" &&
        work.command &&
        input.selectionStart === input.selectionEnd &&
        !window.getSelection()?.toString()
      ) {
        event.preventDefault();
        workTerminalStop();
      } else if (
        !work.command &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        ["ArrowUp", "ArrowDown"].includes(event.key)
      ) {
        event.preventDefault();
        workTerminalRecall(event.key === "ArrowUp" ? -1 : 1, input);
      } else if (event.ctrlKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        work.terminalRuns = [];
        workTerminalPaint();
      }
      return;
    }
    if (input.classList.contains("work-terminal-grip") && ["ArrowUp", "ArrowDown"].includes(event.key) && !work.terminalWide) {
      event.preventDefault();
      box.style.setProperty(
        "--work-terminal-height",
        Math.max(112, $("#workTerminal").getBoundingClientRect().height + (event.key === "ArrowUp" ? 16 : -16)) + "px"
      );
      return;
    }
    if (["ArrowLeft", "ArrowRight"].includes(event.key) && /** @type {HTMLElement} */ (event.target).classList.contains("work-resize")) {
      const width = $(".work-explorer").getBoundingClientRect().width;
      box.style.setProperty("--work-tree-width", Math.max(112, width + (event.key === "ArrowLeft" ? -12 : 12)) + "px");
      event.preventDefault();
      return;
    }
    // 临时页签的键盘固定：Enter 仍只是选签（浏览器对按钮的默认激活），Shift+Enter 才固定，与双击同一条路。
    const tabButton = /** @type {HTMLElement|null} */ (event.target)?.closest?.("[data-work-tab]");
    if (tabButton && event.key === "Enter" && event.shiftKey) {
      event.preventDefault();
      return workPinTab(Number(tabButton.dataset.workTab));
    }
    const row = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (event.target).closest(".work-row")),
      key = event.key.toLowerCase();
    if (event.shiftKey && event.altKey && !event.ctrlKey && !event.metaKey && (key === "r" || key === "c")) {
      const targetPath = row?.dataset.workFile || row?.dataset.workDir || (!active?.diff ? active?.path : "") || work.root;
      if (!targetPath) return;
      event.preventDefault();
      if (key === "r") void workRevealPath(targetPath);
      else void workCopyPath(workDisplayPath(targetPath));
      return;
    }
    if (row && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const rowPath = row.dataset.workFile || row.dataset.workDir || "";
      if (event.key === "F2" && rowPath && work.mode === "list") {
        event.preventDefault();
        return workStartRename(rowPath);
      }
      if (event.key === "Delete" && rowPath && (work.mode === "list" || (work.mode === "search" && row.dataset.workFile))) {
        event.preventDefault();
        return void workDeletePath(rowPath, !!row.dataset.workDir);
      }
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!row) return;
    event.preventDefault();
    if (event.key === "Enter" && row.dataset.workFile) workOpenPath(row.dataset.workFile, row, true);
    else row.click();
  });
}
