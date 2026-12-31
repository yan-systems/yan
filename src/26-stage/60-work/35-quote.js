// 言 · 工作区 · 只在划选时认出处。预览可能借看了另一份，终端也可能早已换了目录。
/** @param {string} source @param {number} start @param {string} text */
function workQuoteLines(source, start, text) {
  const count = value => (value.match(/\n/g) || []).length,
    first = 1 + count(source.slice(0, start)),
    last = first + count(text.trimEnd());
  return `#L${first}${last > first ? `-L${last}` : ""}`;
}
// 并排对照的两栏在页面里逐行交错；只取范围内的字，再依题头分栏，不能把两版拼成一段原文。
/** @param {Element} host @param {Range} range */
function workQuoteDiff(host, range) {
  const diff = host.closest(".split-diff"),
    heads = host.closest(".change-diff")?.querySelector(".work-diff-head")?.children;
  if (!diff || !heads) return "";
  const sides = [[], []];
  for (const cell of diff.children) {
    if (!range.intersectsNode(cell) || cell.classList.contains("e")) continue;
    const part = range.cloneRange();
    if (!cell.contains(range.startContainer)) part.setStart(cell, 0);
    if (!cell.contains(range.endContainer)) part.setEnd(cell, cell.childNodes.length);
    sides[cell.matches(":nth-child(odd)") ? 0 : 1].push(part.toString());
  }
  return sides
    .map((lines, i) => (lines.join("\n").trim() ? `${heads[i].textContent}：\n${lines.join("\n")}` : ""))
    .filter(Boolean)
    .join("\n");
}
/** @returns {(Quote & {rect: DOMRect, quoteOnly: true}) | null} */
function workSelectionAnchor() {
  if (!work.open || view !== "chat") return null;
  const selection = getSelection(),
    active = document.activeElement,
    editor = active instanceof HTMLTextAreaElement && active.closest("#workContent .file-viewer-text") ? active : null,
    range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null,
    node = range?.commonAncestorContainer,
    host = editor || (node instanceof Element ? node : node?.parentElement),
    output = host?.closest("#workTerminalOutput .work-run-text"),
    paper = host?.closest("#workContent .file-viewer-text");
  if (!host || (!output && !paper) || host.closest("[inert], .hidden, .file-viewer-note, .viewer-tabs, .work-table-actions")) return null;
  let text = editor ? editor.value.slice(editor.selectionStart, editor.selectionEnd) : selection.toString();
  if (!text.trim()) return null;
  // 编辑框的选区不属于正文 Range；旧内核量不到时，浮签仍落在编辑框可见的部分。
  /** @type {HTMLTextAreaElement & {createValueRange?:(start:number, end:number)=>{getBoundingClientRect:()=>DOMRect}}} */
  const input = editor;
  const rect = input
      ? (input.createValueRange?.(input.selectionStart, input.selectionEnd).getBoundingClientRect() ?? input.getBoundingClientRect())
      : range.getBoundingClientRect(),
    box = $(output ? "#workTerminalBody" : "#fileViewerStage").getBoundingClientRect(),
    top = Math.max(rect.top, box.top),
    bottom = Math.min(rect.bottom, box.bottom);
  if (bottom <= top || !rect.width) return null;
  let label, source;
  if (output) {
    const id = output.closest("details")?.dataset.run,
      run = work.terminalRuns.find(item => item.id === id);
    if (!run) return null;
    label = t("终端");
    source = `${label} · ${run.cwd}`;
  } else {
    const { tab, file, same } = workViewingTarget(),
      diff = paper.classList.contains("change-diff"),
      path = diff && tab?.diff ? tab.path : file;
    if (!path) return null;
    let where = "";
    if (diff) {
      text = workQuoteDiff(host, range);
      if (!text) return null;
    } else {
      const code = host.closest("pre.file-viewer-code");
      if (editor?.matches(".work-file-editor")) where = workQuoteLines(editor.value, editor.selectionStart, text);
      else if (code && range.startContainer === code.firstChild) where = workQuoteLines(code.textContent, range.startOffset, text);
      if (same && workDirty(path)) where += ` · ${t("未保存")}`;
    }
    label = t`工作区 · ${relInside(work.root, path) || path}` + where;
    source = t`工作区文件：${path}` + where;
  }
  const excerpt = text.length > 1200 ? text.slice(0, 1200) + "…" : text;
  return {
    text: `${label}　「${excerpt}」`,
    model: `${source}\n${excerpt}`,
    rect: new DOMRect(rect.left, top, rect.width, bottom - top),
    quoteOnly: true
  };
}
