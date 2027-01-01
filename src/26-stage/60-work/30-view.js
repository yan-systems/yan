// 言 · 工作区 · 视图渲染：改动/目录行、HTML 骨架、页签条与焦点恢复
/** 一条簿录 @typedef {{ dir: boolean, name: string, path: string, where?: string, note?: string, size?: number|null, when?: string, state?: string }} WorkRow */
/** 这一答的改动与改动条共用统计口径。 */
function workChangedFiles() {
  return changeStats(latestChangeReply(currentConversation())).files.map(({ path, created }) => ({ path, created }));
}
// 每次画树只归并一次，展开的各层共用。只认原步骤能还原的绝对路，不拿展示根补旧记录。
function workTreeMarks() {
  if (work.mode !== "list") return null;
  const marks = new Map();
  for (const file of workChangedFiles()) {
    if (!changeAbsPath(file.path, "")) continue;
    const key = workPathKey(file.path);
    if (file.created || !marks.has(key)) marks.set(key, file.created ? "add" : "mod");
  }
  return marks.size ? marks : null;
}
/** @param {Message} message @param {string} path */
function workDiffHtml(message, path) {
  const html = changeDiffHtml(message, path),
    missing = work.changeEntries.get(path)?.kind === "missing",
    note = missing ? `<p class="file-viewer-note">${escapeHtml(t("文件当前不存在；下方是已记录的历史操作。"))}</p>` : "";
  let head = "";
  if (html.includes('class="tool-diff"')) {
    head = `<div class="work-diff-head"><span>${t("改动前")}</span><span>${t("改动后")}</span></div>`;
  }
  return html.replace('<div class="file-viewer-text change-diff">', `<div class="file-viewer-text change-diff">${note}${head}`);
}
/** 改动那一面的条子：新建石绿、修改泥金；当前缺件用灰，不能把 stat 缺失当成这一答的删除记录。 @returns {WorkRow[]} */
function workChangeRows() {
  if (!work.full) return [];
  const rows = [];
  const base = slashed(currentConversation()?.workdir || archiveDir());
  for (const file of work.changeFiles) {
    const rel = base ? relInside(base, file.path) : "",
      entry = work.changeEntries.get(file.path),
      cut = file.path.lastIndexOf("/");
    rows.push({
      dir: false,
      name: cut < 0 ? file.path : file.path.slice(cut + 1),
      where: cut < 0 ? "" : parentDir(rel || file.path),
      path: file.path,
      size: entry ? entry.size : null,
      when: entry?.modifiedAt ? formatDay(entry.modifiedAt) : "",
      note: entry?.kind === "missing" ? t("当前不存在") : "",
      state: entry?.kind === "missing" ? "missing" : entry?.kind === "file" ? (file.created ? "add" : "mod") : ""
    });
  }
  return rows.sort((a, b) => `${a.where}/${a.name}`.localeCompare(`${b.where}/${b.name}`, "zh-CN"));
}
/** 这一眼要画的条子：夹在前、件在后 @returns {WorkRow[]} */
function workRows() {
  if (work.mode === "changes") return workChangeRows();
  if (work.mode === "search") return work.searchRows;
  return workDirectoryRows(work.root, work.dirs, work.entries);
}
function workDirectoryRows(root, dirs, entries) {
  return [
    ...dirs
      .map(dir => ({
        dir: true,
        name: dir.name,
        path: joinFile(root, dir.path),
        note: folderCountNote(dir.files, dir.folders),
        when: dir.modifiedAt ? formatDay(dir.modifiedAt) : ""
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    ...entries
      .map(entry => ({
        dir: false,
        name: entry.name,
        path: joinFile(root, entry.path),
        size: entry.size,
        when: formatDay(entry.modifiedAt)
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
  ];
}
function workViewsHtml() {
  const views = [
    ["list", "工作区", "worktree"],
    ["changes", "改动", "workdiff"],
    ["search", "搜索", "search"]
  ];
  const buttons = views
    .map(([mode, label, icon]) => {
      return `<button type="button" data-work-mode="${mode}" aria-pressed="${!work.collapsed && work.mode === mode}" title="${t(label)}" aria-label="${t(label)}">${brushIcon(icon)}</button>`;
    })
    .join("");
  return `<div class="stage-views" role="group" aria-label="${t("工作区")}">${buttons}<button type="button" data-work-terminal aria-pressed="${work.terminal}" title="${t("终端")}" aria-label="${t("终端")}">${brushIcon("code")}</button></div>`;
}
function workShellHtml() {
  return `<div class="work-inner"><div class="work-rail">${workViewsHtml()}</div><div class="work-explorer"><div class="work-bar"><div id="workCrumbs" class="library-crumbs"></div><div class="work-bar-acts" role="group" aria-label="${t("目录操作")}"><button type="button" data-work-new="file" title="${t("新建文件")}" aria-label="${t("新建文件")}">${brushIcon("newfile")}</button><button type="button" data-work-new="dir" title="${t("新建文件夹")}" aria-label="${t("新建文件夹")}">${brushIcon("newdir")}</button><button type="button" data-work-refresh title="${t("刷新目录")}" aria-label="${t("刷新目录")}">${brushIcon("reload")}</button><button type="button" class="hidden" data-work-collapse title="${t("全部收起")}" aria-label="${t("全部收起")}">${brushIcon("workcollapse")}</button><span class="work-bar-sep" aria-hidden="true"></span><button type="button" data-work-pick title="${t("选择文件夹…")}" aria-label="${t("选择文件夹…")}">${brushIcon("folder")}</button></div></div><form id="workFind" class="hidden"><input type="search" aria-label="${t("搜索文件内容")}" placeholder="${t("搜索文件内容")}" maxlength="200"><button type="submit" title="${t("搜索")}" aria-label="${t("搜索")}">${brushIcon("search")}</button></form><div id="workStrips" class="work-tree"></div><i id="workCtxAt" class="stage-pick-at" aria-hidden="true"></i></div><div class="work-resize" role="separator" aria-orientation="vertical" aria-label="${t("调整目录栏宽度")}" tabindex="0"></div><section class="work-editor"><div class="work-tabbar"><div id="workTabs" class="work-tabs" role="tablist"></div><div id="workDocMode" class="work-docmode stage-views"></div></div><div id="workContent" class="work-content">${workEmptyBody(t("选择文件以查看"))}</div>${workTerminalHtml()}</section></div>`;
}
function workTerminalHtml() {
  const button = (action, label, icon) =>
    `<button type="button" data-work-${action} title="${t(label)}" aria-label="${t(label)}">${brushIcon(icon)}</button>`;
  return `<section id="workTerminal" class="work-terminal hidden"><div class="work-terminal-grip" role="separator" aria-orientation="horizontal" aria-label="${t("调整终端高度")}" tabindex="0"></div><div class="work-terminal-head"><span id="workTerminalShell"></span><span class="work-terminal-actions">${button("stop", "停止", "stop")}${button("clear", "清空终端", "strike")}${button("terminal-wide", "展开终端", "wide")}<button type="button" data-work-terminal title="${t("关闭")}" aria-label="${t("关闭")}">×</button></span></div><div id="workTerminalBody" class="work-terminal-body"><div id="workTerminalOutput"></div><form id="workCommand"><span id="workTerminalPrompt"></span><input aria-label="${t("输入指令")}" autocomplete="off" spellcheck="false"><button type="submit" title="${t("运行")}" aria-label="${t("运行")}">${brushIcon("play")}</button></form></div></section>`;
}
function workEmptyBody(text) {
  return `<div class="stage-empty work-empty">${brushIcon("folder", "work-leaf")}<span>${escapeHtml(text)}</span></div>`;
}
// 省下的层和栏上的层出自同一条路；UNC 的主机与共享名一起留在栏上，不拿共享根作跳转目标。
function workCrumbTrail() {
  const parts = workParts(work.root),
    crumbs = parts.map((name, i) => ({ name, at: workAt(work.root, parts, i + 1) })),
    keep = work.root.startsWith("//") ? 2 : 1,
    more = parts.length > 4 ? crumbs.splice(keep, parts.length - keep - 2, { name: "…", at: "" }) : [];
  if (parts.length && work.root.startsWith("/") && !work.root.startsWith("//")) crumbs.unshift({ name: "/", at: "/" });
  return { crumbs, more };
}
function workCrumbsHtml() {
  if (work.mode === "changes") return t("改动");
  if (work.mode === "search") return t("搜索");
  const { crumbs } = workCrumbTrail();
  if (!crumbs.length) {
    if (!work.root) return "";
    return `<button type="button" class="here" data-work-pick title="${escapeHtml(work.root)}">${escapeHtml(work.root)}</button>`;
  }
  return crumbs
    .map((crumb, i) => {
      const sep = i ? `<span class="sep" aria-hidden="true">›</span>` : "";
      if (i === crumbs.length - 1)
        return `${sep}<button type="button" class="here" data-work-pick title="${escapeHtml(crumb.at)}" aria-label="${t("选择文件夹…")}">${escapeHtml(crumb.name)}</button>`;
      if (crumb.at === "/" || /^[a-z]:$/i.test(crumb.at) || (crumb.at.startsWith("//") && workParts(crumb.at).length <= 2))
        return `${sep}<span>${escapeHtml(crumb.name)}</span>`;
      if (!crumb.at)
        return `${sep}<button type="button" data-work-more title="${t("省略的目录")}" aria-label="${t("省略的目录")}">…</button>`;
      return `${sep}<button type="button" data-work-dir="${escapeHtml(crumb.at)}" title="${escapeHtml(crumb.at)}">${escapeHtml(crumb.name)}</button>`;
    })
    .join("");
}
/** @param {string} dir @param {number} depth @returns {Part|null} */
function workCreatePart(dir, depth) {
  if (!work.creating || work.mode !== "list" || work.creating.dir !== dir) return null;
  const kind = work.creating.kind,
    indent = Math.min(depth, 30) * 14,
    icon = kind === "dir" ? caseFigure() : fileFigure(""),
    label = kind === "dir" ? t("新建文件夹") : t("新建文件"),
    placeholder = kind === "dir" ? t("文件夹名称") : t("文件名（如 notes.md、.gitignore）"),
    html = `<div class="work-row renaming" data-work-create="${kind}" style="--work-indent:${indent}px"><span class="work-chevron"></span><span>${icon}</span><input class="work-rename" type="text" value="" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(label)}" spellcheck="false" autocomplete="off"></div>`;
  return { key: `create:${kind}:${dir}`, sig: `create:${kind}:${dir}`, html: () => html };
}
/** 夹里的提示和文件同行对齐，不能留下 syncList 看不到的裸文本。 @param {string} path @param {number} depth @param {Map<string,string>|null} marks @returns {Part[]} */
function workBranchParts(path, depth, marks) {
  const branch = work.branches.get(path);
  if (!branch) return [];
  const note = branch.loading && !branch.ready ? t("正在翻…") : branch.error;
  if (note) return [{ key: "status", sig: note, html: () => `<span>${escapeHtml(note)}</span>` }];
  const createPart = workCreatePart(path, depth + 1),
    parts = [...(createPart ? [createPart] : []), ...workRowParts(workDirectoryRows(path, branch.dirs, branch.entries), depth + 1, marks)];
  if (!parts.length) {
    const empty = t("此层尚空");
    parts.push({ key: "status", sig: empty, html: () => `<span>${escapeHtml(empty)}</span>` });
  }
  if (branch.truncated) {
    const notice = t("目录列表已截断");
    parts.push({ key: "truncated", sig: notice, html: () => `<small>${escapeHtml(notice)}</small>` });
  }
  return parts;
}
/** @param {WorkRow} row @param {number} [depth] */
function workRowMeta(row, depth = 0) {
  const name = escapeHtml(row.name),
    path = escapeHtml(row.path),
    details = [row.path, row.note, row.size == null ? "" : formatFileSize(row.size), row.when].filter(Boolean).join(" · "),
    indent = Math.min(depth, 30) * 14,
    renaming = work.mode === "list" && work.renaming === row.path;
  return { name, path, details, indent, renaming };
}
function workDirHeadHtml(row, depth = 0) {
  const { name, path, details, indent, renaming } = workRowMeta(row, depth),
    expanded = work.expanded.has(row.path),
    nameHtml = renaming
      ? `<input class="work-rename" type="text" value="${name}" aria-label="${escapeHtml(t("重命名"))}" spellcheck="false" autocomplete="off">`
      : `<strong>${name}</strong>`;
  return `<div class="work-row${renaming ? " renaming" : ""}" role="button" tabindex="${renaming ? "-1" : "0"}" data-work-dir="${path}" aria-expanded="${expanded}" style="--work-indent:${indent}px" title="${escapeHtml(details)}"><span class="work-chevron">›</span><span>${caseFigure()}</span>${nameHtml}</div>`;
}
function workRowHtml(row, depth = 0, marks = workTreeMarks()) {
  const { name, path, details, indent, renaming } = workRowMeta(row, depth);
  if (row.dir) {
    const expanded = work.expanded.has(row.path),
      children = expanded
        ? workBranchParts(row.path, depth, marks)
            .map(part => part.html())
            .join("")
        : "";
    return `<div data-work-branch="${path}">${workDirHeadHtml(row, depth)}${expanded ? `<div class="work-children">${children}</div>` : ""}</div>`;
  }
  const nameHtml = renaming
    ? `<input class="work-rename" type="text" value="${name}" aria-label="${escapeHtml(t("重命名"))}" spellcheck="false" autocomplete="off">`
    : `<span class="work-name"><strong>${name}</strong>${row.where ? `<small>${escapeHtml(row.where)}</small>` : ""}${work.mode !== "list" && row.note ? `<small>${escapeHtml(row.note)}</small>` : ""}</span>`;
  return `<div class="work-row${renaming ? " renaming" : ""}" role="button" tabindex="${renaming ? "-1" : "0"}" data-work-file="${path}" style="--work-indent:${indent}px" title="${escapeHtml(details)}"><span class="work-chevron"></span><span>${fileFigure(row.name, "", row.state || marks?.get(workPathKey(row.path)))}</span>${nameHtml}</div>`;
}
/** @param {WorkRow[]} rows @param {number} [depth] @param {Map<string,string>|null} [marks] @returns {Part[]} */
function workRowParts(rows, depth = 0, marks = workTreeMarks()) {
  return rows.map((row, index) => {
    const renaming = work.mode === "list" && work.renaming === row.path;
    if (row.dir) {
      // 目录签名只记自身标题行与展开态；子树仅在新建时拼 HTML，更新时交给 syncList 按层懒对齐，避免深层目录 2^d 重复拼接与解析
      const headHtml = workDirHeadHtml(row, depth),
        sig = renaming ? `rename:${row.path}` : headHtml;
      return {
        key: `dir:${row.path}`,
        sig,
        always: true,
        html: () => workRowHtml(row, depth, marks),
        paint: (el, created) => {
          if (created) return;
          const expanded = work.expanded.has(row.path);
          if (/** @type {any} */ (el)._sig !== sig) {
            const head = /** @type {HTMLElement|null} */ (el.firstElementChild),
              freshHead = elementFrom(headHtml);
            if (head && freshHead) {
              const wasRenaming = head.classList.contains("renaming"),
                nowRenaming = freshHead.classList.contains("renaming");
              if (wasRenaming !== nowRenaming) head.replaceWith(freshHead);
              else if (!nowRenaming) {
                head.setAttribute("aria-expanded", String(expanded));
                head.setAttribute("title", freshHead.getAttribute("title") || "");
                head.setAttribute("style", freshHead.getAttribute("style") || "");
              }
            }
          }
          let box = el.children[1];
          if (!expanded) {
            if (box) box.remove();
            return;
          }
          if (!box) {
            box = document.createElement("div");
            box.className = "work-children";
            el.append(box);
          }
          syncList(box, workBranchParts(row.path, depth, marks));
        }
      };
    }
    const html = workRowHtml(row, depth, marks);
    return {
      key: work.mode === "search" ? `search:${index}:${row.path}` : `file:${row.path}`,
      sig: html,
      html: () => html,
      paint: (el, created) => {
        if (created) return;
        // 同一行内容真变了（大小、状态）也只在原地改细节，保住整行节点，双击才不会被吃掉。
        const fresh = elementFrom(html),
          wasRenaming = el.classList.contains("renaming"),
          nowRenaming = fresh.classList.contains("renaming"),
          icon = el.children[1],
          nextIcon = fresh.children[1];
        if (icon && nextIcon && icon.innerHTML !== nextIcon.innerHTML) icon.innerHTML = nextIcon.innerHTML;
        if (wasRenaming !== nowRenaming) {
          el.className = fresh.className;
          el.setAttribute("tabindex", fresh.getAttribute("tabindex") || "0");
          el.children[2]?.replaceWith(fresh.children[2]);
          return;
        }
        if (nowRenaming) return;
        const nameBox = el.children[2],
          nextName = fresh.children[2];
        el.setAttribute("title", fresh.getAttribute("title") || "");
        el.setAttribute("style", fresh.getAttribute("style") || "");
        if (nameBox && nextName && nameBox.innerHTML !== nextName.innerHTML) nameBox.innerHTML = nextName.innerHTML;
      }
    };
  });
}
// 未存的改动挂在页签上：那一粒朱点自己就是保存（点它即存），不另立一枚「保存」钮——
// 工具条上都是符号，忽然夹一枚写字的方框，既不合旁边几枚的分寸，也把「览 / 源」与「编辑」隔成了两截。
/** @param {number} index */
function workSaveDotHtml(index) {
  return `<button type="button" class="work-dirty-dot" data-work-save="${index}" title="${t("保存")} · Ctrl/⌘+S" aria-label="${t("保存")}"></button>`;
}
// 同一件的原文与改动不算重名。按路径键数相同的尾段，显示时仍用各自的原写法。
function workTabDirs() {
  const keys = work.tabs.map(tab => workPathKey(tab.path)),
    seen = new Set(),
    shared = new Set();
  for (const key of new Set(keys)) {
    let tail = "";
    for (const part of key.split("/").reverse()) {
      tail = tail ? `${part}/${tail}` : part;
      if (seen.has(tail)) shared.add(tail);
      seen.add(tail);
    }
  }
  return keys.map((key, index) => {
    const parts = key.split("/");
    let depth = 1;
    while (depth < parts.length && shared.has(parts.slice(-depth).join("/"))) depth++;
    if (depth === 1) return "";
    return workCleanDir(work.tabs[index].path).split("/").slice(-depth, -1).join("/") || "/";
  });
}
/** @param {any} tab @param {number} index @param {string} dir */
function workTabHtml(tab, index, dir) {
  const dirty = !tab.diff && workDirty(tab.path),
    title = tab.path + (tab.pinned ? "" : " · " + t("双击或 Shift+Enter 固定页签")) + (dirty ? " · " + t("未保存") : "");
  return `<div class="work-tab${tab.pinned ? "" : " work-tab-preview"}${index === work.active ? " on" : ""}"><button type="button" role="tab" data-work-tab="${index}" aria-selected="${index === work.active}" title="${escapeHtml(title)}">${tab.diff ? brushIcon("workdiff") : fileFigure(tab.path.split("/").pop())}<span>${escapeHtml(tab.path.split("/").pop())}</span><small>${escapeHtml(dir)}</small></button>${dirty ? workSaveDotHtml(index) : ""}<button type="button" data-work-tab-close="${index}" aria-label="${t("关闭")}">×</button></div>`;
}
// 工作区此刻「所看的那一份」：活动页签自己，还是从文档引用借看的另一份。借看不加页签、× / Esc 可退回原页签；
// 要编辑就由截出来的那枚按钮显式把这份开成页签再进编辑。「所看的是不是这一页签」只在这一处判——工具条、关闭、
// 位置记忆、转编辑与迟到的回包都读它，别再各自摸 viewerSource（漏一处就多一个隐式状态）。
function workViewingTarget() {
  const tab = work.tabs[work.active] || null,
    // 只看预览器此刻是不是落在工作区这一面；work.open 是这一面的开合，切走时先关它、再记位置，不能掺进判据
    file = viewerHost === "stage" && isShown("#fileViewer") ? slashed(viewerSource?.file || "") : "",
    // diff 页签看的是这一答的改动，没有「本份文件」；此时若从预览里又点开一份，照样算借看
    own = tab && !tab.diff ? slashed(tab.path) : "",
    same = !!file && !!own && workPathKey(file) === workPathKey(own);
  return { tab, file, own, same, revision: viewerRevision, borrowed: file && !same ? file : "" };
}
// 工具条上的「览 / 源」两枚：只在真能切的时候挂。
// 表格与 .ipynb 的源码视图只有进了编辑才有（那时是整份纯文本的编辑框）；没进编辑时表格预览按原件开头一段
// 解析（最多 400 行、200 万字符），交不出全份原文——挂着它只会把同一张表再画一遍，按下却什么也不变。
function workRawToggleHtml(active, editing) {
  if (!active || active.diff) return "";
  const kind = fileKind(active.path).view,
    ext = fileExtension(active.path);
  if (kind !== "markdown" && kind !== "html" && !(editing && (kind === "table" || ext === "ipynb"))) return "";
  const viewLabel = kind === "table" ? t("表格") : t("预览");
  return `<button type="button" data-work-raw="false" aria-pressed="${!active.raw}" title="${viewLabel}" aria-label="${viewLabel}">${brushIcon("preview")}</button><button type="button" data-work-raw="true" aria-pressed="${active.raw}" title="${t("源码")}" aria-label="${t("源码")}">${brushIcon("code")}</button>`;
}
function workPaintTabs() {
  const tabs = $("#workTabs"),
    mode = $("#workDocMode");
  if (!tabs || !mode) return;
  const dirs = workTabDirs();
  syncList(
    tabs,
    work.tabs.map((tab, index) => {
      const dir = dirs[index],
        html = workTabHtml(tab, index, dir);
      return {
        key: `${tab.diff ? "diff" : "file"}:${tab.path}`,
        sig: html,
        html: () => html,
        paint: (el, created) => {
          if (created) return;
          const button = /** @type {HTMLElement|null} */ (el.children[0]),
            close = /** @type {HTMLElement|null} */ (el.querySelector("[data-work-tab-close]")),
            selected = index === work.active,
            dirty = !tab.diff && workDirty(tab.path);
          el.classList.toggle("work-tab-preview", !tab.pinned);
          el.classList.toggle("on", selected);
          if (button) {
            button.dataset.workTab = String(index);
            const hint = button.querySelector("small");
            if (hint && hint.textContent !== dir) hint.textContent = dir;
            button.setAttribute("aria-selected", String(selected));
            button.title = tab.path + (tab.pinned ? "" : " · " + t("双击或 Shift+Enter 固定页签")) + (dirty ? " · " + t("未保存") : "");
          }
          // 那粒朱点随脏净来去：它在页签按钮之外另立一枚，点它即存（嵌套一枚按钮会坏掉页签那一下点按）
          const dot = /** @type {HTMLElement|null} */ (el.querySelector("[data-work-save]"));
          if (dirty && !dot) close?.insertAdjacentHTML("beforebegin", workSaveDotHtml(index));
          else if (!dirty && dot) dot.remove();
          else if (dot) dot.dataset.workSave = String(index);
          if (close) close.dataset.workTabClose = String(index);
        }
      };
    })
  );
  const active = work.tabs[work.active],
    borrowed = workViewingTarget().borrowed,
    editing = active && !active.diff && workDrafts.has(active.path);
  // 借看的是另一份：不给原页签的「览 / 源」（那会切到别处的源码），只留它自己能做的
  let views = borrowed ? "" : workRawToggleHtml(active, editing);
  if (!borrowed && active?.diff && work.changeEntries.get(active.path)?.kind === "file")
    views = `<button type="button" data-work-current title="${t("查看当前文件")}" aria-label="${t("查看当前文件")}">${brushIcon("preview")}</button>`;
  let edit = "";
  if (borrowed) {
    // 借看的这一份可能在工作根之外（预览取件不限根）。编辑走 /api/work/read 的 roam:false，根外必然报
    // 「路径越出了工作目录」：给了入口就是一条必死的路，还留下一张只能看不能改的页签。根外的只当只读借看
    if (workCanEdit({ path: borrowed, diff: false }) && relInside(work.root, borrowed))
      edit = `<button type="button" data-work-edit-borrowed title="${t("编辑")}" aria-label="${t("编辑")}">${brushIcon("edit")}</button>`;
  } else if (workCanEdit(active)) {
    // 存不存看页签上那粒朱点，工具条只留进 / 出编辑这一枚
    edit = `<button type="button" data-work-edit aria-pressed="${!!editing}" title="${editing ? t("退出编辑") : t("编辑")}" aria-label="${editing ? t("退出编辑") : t("编辑")}">${brushIcon("edit")}</button>`;
  }
  stageSetHtml(mode, views + edit);
}
// 目录树重画（展开回包、工具刷新）时记住焦点落在哪一行：整树换掉后焦点会掉到 body，键盘的下一步就从别处开始了。
// 只认稳定的路径；重画前焦点已经移到工作区之外（点了工具栏、输入框）就不抢回来。
function workFocusKey() {
  if (document.activeElement?.classList?.contains("work-rename")) return null;
  const row = document.activeElement?.closest?.("#workStrips .work-row");
  if (!row) return null;
  if (row.dataset.workFile) return { file: row.dataset.workFile };
  if (row.dataset.workDir) return { dir: row.dataset.workDir };
  return null;
}
function workRestoreFocus(key) {
  if (!key) return;
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  const row = key.file
    ? document.querySelector(`#workStrips .work-row[data-work-file="${CSS.escape(key.file)}"]`)
    : document.querySelector(`#workStrips .work-row[data-work-dir="${CSS.escape(key.dir)}"]`);
  row?.focus({ preventScroll: true });
}
// 目录排序可能挪动正在编辑的那行：同步列表引起的失焦不是用户提交。
/** @type {HTMLInputElement|null} */
let workInlineRepaint = null;
function workPaint() {
  const box = $("#stageWork");
  if (!box) return;
  const focus = workFocusKey();
  $("#stageWorkBtn").setAttribute("aria-pressed", String(work.open));
  box.classList.toggle("hidden", !work.open);
  if (!work.open) return;
  if (!$("#workContent")) box.innerHTML = workShellHtml();
  box.classList.toggle("work-collapsed", work.collapsed);
  $(".work-explorer").inert = work.collapsed;
  $(".work-resize").inert = work.collapsed;
  box.classList.toggle("work-find-mode", work.mode !== "list");
  stageSetHtml($("#workCrumbs"), workCrumbsHtml());
  $("#workFind").classList.toggle("hidden", work.mode !== "search");
  const findInput = /** @type {HTMLInputElement|null} */ ($("#workFind input"));
  if (findInput) {
    const scope = work.searchDir && work.searchDir !== "." ? work.searchDir : "";
    findInput.placeholder = scope ? t`在 ${scope} 中搜索` : t("搜索文件内容");
  }
  /** @type {HTMLButtonElement} */ for (const button of document.querySelectorAll("#stageWork [data-work-new]"))
    button.disabled = !work.root || work.mode !== "list";
  const refreshBtn = /** @type {HTMLButtonElement|null} */ ($("#stageWork [data-work-refresh]"));
  if (refreshBtn) refreshBtn.disabled = !work.root;
  const rows = workRows(),
    createPart = workCreatePart(work.root, 0);
  // 收起父夹仍记得子夹的展开态；只看第一层有没有真正展开的夹。
  $("#stageWork [data-work-collapse]").classList.toggle(
    "hidden",
    work.mode !== "list" || !rows.some(row => row.dir && work.expanded.has(row.path))
  );
  let empty = t("此层尚空");
  if (work.mode === "search") empty = work.searchStatus;
  else if (work.error) empty = t`目录不可用：${work.error}`;
  else if (!work.root && work.mode === "list") empty = t("选择文件夹…");
  else if (!work.full) empty = t("正在翻…");
  else if (work.mode === "changes") empty = t("这一答还没改过文件");
  let notice = "";
  if (work.mode === "list" && work.truncated) notice = t("目录列表已截断");
  else if (work.mode === "search" && rows.length && work.searchStatus) notice = work.searchStatus;
  const listParts = [...(createPart ? [createPart] : []), ...workRowParts(rows)];
  const parts = [
    ...(listParts.length
      ? listParts
      : [{ key: "empty", sig: empty, html: () => `<small class="work-tree-note">${escapeHtml(empty)}</small>` }]),
    ...(notice ? [{ key: "notice", sig: notice, html: () => `<small class="work-tree-note">${escapeHtml(notice)}</small>` }] : [])
  ];
  const inline = /** @type {HTMLInputElement|null} */ ($("#workStrips .work-rename:focus")),
    inlineTicket = work.inlineTicket,
    selection = inline && { start: inline.selectionStart, end: inline.selectionEnd, direction: inline.selectionDirection };
  workInlineRepaint = inline;
  try {
    syncList($("#workStrips"), parts);
  } finally {
    workInlineRepaint = null;
  }
  if (inline?.isConnected && inlineTicket === work.inlineTicket && document.activeElement !== inline) {
    inline.focus({ preventScroll: true });
    if (selection) inline.setSelectionRange(selection.start, selection.end, selection.direction || undefined);
  }
  // 选中态就地更新：首次点击不能替换目录行，否则浏览器可能丢掉紧随的双击。
  const active = work.tabs[work.active];
  for (const row of document.querySelectorAll("#workStrips [data-work-file]")) {
    const selected = String(
      active?.path === /** @type {HTMLElement} */ (row).dataset.workFile && active.diff === (work.mode === "changes")
    );
    if (row.getAttribute("aria-current") !== selected) row.setAttribute("aria-current", selected);
  }
  for (const button of document.querySelectorAll("#stageWork [data-work-mode]")) {
    const el = /** @type {HTMLElement} */ (button);
    el.setAttribute("aria-pressed", String(!work.collapsed && el.dataset.workMode === work.mode));
  }
  workTerminalPaint();
  workPaintTabs();
  workRestoreFocus(focus);
}
