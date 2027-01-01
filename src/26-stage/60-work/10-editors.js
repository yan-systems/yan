// 言 · 工作区 · 编辑器：文本、CSV/TSV、Markdown 块与行内格、Notebook 与 Office 行内编辑
function workBindTextArea(input, onChange, { indent = true } = {}) {
  workSyncTextareaHeight(input);
  input.addEventListener("input", () => {
    workSyncTextareaHeight(input);
    onChange(input.value);
  });
  if (!indent) return;
  input.addEventListener("keydown", event => {
    if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    event.preventDefault();
    const start = input.selectionStart ?? 0,
      end = input.selectionEnd ?? 0,
      value = input.value;
    if (!event.shiftKey && start === end) {
      if (!document.execCommand?.("insertText", false, "  ")) input.setRangeText("  ", start, end, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1,
      lineEndIndex = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end),
      lineEnd = lineEndIndex < 0 ? value.length : lineEndIndex,
      lines = value.slice(lineStart, lineEnd).split("\n");
    let firstDelta = 0,
      totalDelta = 0;
    const next = lines
      .map((line, i) => {
        if (!event.shiftKey) {
          if (i === 0) firstDelta = 2;
          totalDelta += 2;
          return "  " + line;
        }
        const cut = line.startsWith("\t") ? 1 : line.startsWith("  ") ? 2 : line.startsWith(" ") ? 1 : 0;
        if (i === 0) firstDelta = -cut;
        totalDelta -= cut;
        return line.slice(cut);
      })
      .join("\n");
    input.setRangeText(next, lineStart, lineEnd, "preserve");
    input.setSelectionRange(Math.max(lineStart, start + firstDelta), Math.max(lineStart, end + totalDelta));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function workMoveCellCaret(target) {
  target.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(target);
  range.collapse(false);
  const sel = document.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}
// 可编辑格里的纯文本：浏览器把换行画成 <div>、<br> 这类块，textContent 会把它们连成一串，
// 粘贴两行再保存就成了「第一行第二行」。按块与 <br> 还原成 \n，读写与序列化才和画面上看到的一致。
// 末尾不能无条件裁：格里的数据本身就可能以换行结尾（CSV 里 "hello\n"），一裁就静默丢字；
// 但粘完多行后浏览器常在末尾补一个空块，那一个是可编辑占位，不是用户多敲的一行。
function workCellText(el) {
  const lines = [];
  let current = "",
    tailEmptyBlock = false;
  const isBlock = node => node.nodeType === 1 && ["div", "p", "li"].includes(node.nodeName.toLowerCase());
  const inlineText = node => {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return "";
    if (node.nodeName.toLowerCase() === "br") return "\n";
    let text = "";
    for (const child of node.childNodes) text += inlineText(child);
    return text;
  };
  const blockText = node => {
    const children = [...node.childNodes];
    // 空块里孤零零的 <br> 只是占位，不是一行内容
    if (children.length === 1 && children[0].nodeName?.toLowerCase() === "br") return "";
    let text = "";
    for (const child of children) text += inlineText(child);
    return text;
  };
  for (const node of el.childNodes) {
    if (isBlock(node)) {
      if (current) {
        lines.push(current);
        current = "";
      }
      const text = blockText(node);
      lines.push(text);
      tailEmptyBlock = !text;
    } else {
      current += inlineText(node);
      tailEmptyBlock = false;
    }
  }
  if (current) lines.push(current);
  // 末尾空块是浏览器补的可编辑占位，不是数据行；数据里的末尾换行在文本节点里（"\n"），不受影响
  if (tailEmptyBlock && lines.length > 1) lines.pop();
  const text = lines.join("\n");
  // 只剩换行的：那是空格的占位（数据里的空行会作为文本节点的换行留下）
  return text.replace(/\n/g, "") ? text : "";
}
function workBindTableGrid(table, { selector = "", allowNewline = false } = {}) {
  table.addEventListener("mousedown", event => {
    if (event.button !== 0) return;
    const cell = /** @type {HTMLElement|null} */ (/** @type {Element} */ (event.target).closest("td, th"));
    if (!cell) return;
    const target = cell.matches(selector) ? cell : /** @type {HTMLElement|null} */ (cell.querySelector(selector));
    if (target && document.activeElement !== target && event.target === cell && target !== cell) {
      event.preventDefault();
      target.focus({ preventScroll: true });
    }
  });
  table.addEventListener("keydown", event => {
    const cell = /** @type {HTMLElement|null} */ (/** @type {Element} */ (event.target).closest(selector));
    if (!cell || event.isComposing) return;
    if (event.key === "Tab") {
      const cells = [...table.querySelectorAll(selector)],
        at = cells.indexOf(cell),
        next = cells[at + (event.shiftKey ? -1 : 1)];
      if (!next) return;
      event.preventDefault();
      workMoveCellCaret(next);
      return;
    }
    if (event.key === "Enter") {
      if (allowNewline && (event.altKey || event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const tr = cell.closest("tr"),
        rows = [...table.querySelectorAll("tr")],
        col = [...(tr?.children || [])].indexOf(/** @type {Element} */ (cell.closest("td, th"))),
        step = event.shiftKey ? -1 : 1;
      for (let r = rows.indexOf(tr) + step; r >= 0 && r < rows.length; r += step) {
        const td = rows[r]?.children[col];
        const next = td?.matches(selector) ? td : td?.querySelector(selector);
        if (next) {
          workMoveCellCaret(next);
          break;
        }
      }
      return;
    }
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (workCellText(cell).includes("\n")) return;
      const tr = cell.closest("tr"),
        rows = [...table.querySelectorAll("tr")],
        col = [...(tr?.children || [])].indexOf(/** @type {Element} */ (cell.closest("td, th"))),
        step = event.key === "ArrowUp" ? -1 : 1;
      for (let r = rows.indexOf(tr) + step; r >= 0 && r < rows.length; r += step) {
        const td = rows[r]?.children[col];
        const next = td?.matches(selector) ? td : td?.querySelector(selector);
        if (next) {
          event.preventDefault();
          workMoveCellCaret(next);
          break;
        }
      }
    }
  });
}
function workShowEditorFrame(tab, html, trigger, note = "") {
  showInFileViewer(tab.path.split("/").pop(), html, trigger, t("览"), "stage");
  // 预览落在这一份上之后才画工具条：「览 / 源」与编辑那几枚按「所看的是不是这一页签」来定，
  // 提前画（预览还没换过去时）会把这件当成借看别处，只剩一枚「编辑」（12-07 踩到）
  viewerSource = { file: tab.path };
  workPaintTabs();
  $("#fileViewerOpen").classList.remove("hidden");
  $("#fileViewerNote").textContent = note;
  const stage = $("#fileViewerStage");
  if (note && stage) {
    const moved = stage.querySelector(".file-viewer-note");
    if (moved) moved.classList.add("moved");
  }
  return stage;
}
function workRenderTextEditor(tab, draft, trigger = null, note = "") {
  const stage = workShowEditorFrame(
    tab,
    `<div class="file-viewer-text"><textarea class="work-file-editor" spellcheck="false" aria-label="${escapeHtml(t("编辑"))}"></textarea></div>`,
    trigger,
    note
  );
  const paper = /** @type {HTMLElement} */ (stage.querySelector(".file-viewer-text")),
    input = /** @type {HTMLTextAreaElement} */ (paper.querySelector(".work-file-editor"));
  input.value = draft.text;
  workBindTextArea(
    input,
    value => {
      draft.text = value;
      workPaintTabs();
    },
    { indent: true }
  );
  paper.addEventListener("mousedown", event => {
    if (event.target !== paper || event.button !== 0) return;
    event.preventDefault();
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  });
  const position = workPositions.get(tab.path),
    saved = position?.text;
  // 只在这次点开时交回焦点。先还选区，再还滚距：光标未必在眼前这一屏里。
  if (trigger) input.focus({ preventScroll: true });
  if (saved) input.setSelectionRange(saved.start, saved.end, saved.direction);
  workRestorePosition(position, "text");
}
function workRenderTableEditor(tab, draft, trigger = null) {
  const split = fileExtension(tab.path) === "tsv" ? "\t" : ",",
    // 记录跨度取自打开时的原文：之后正文改短改长，再拿旧跨度切新正文就全错位了
    source = draft.text,
    parsed = scanDelimited(source, split),
    rawRows = parsed.rows.length ? parsed.rows : [[""]],
    cols = Math.max(1, ...rawRows.map(row => row.length));
  if (rawRows.length > 800 || cols > 50 || rawRows.length * cols > 10000) {
    return workRenderTextEditor(tab, draft, trigger, t("表格过大，已切换源码编辑"));
  }
  const rows = rawRows.map(row => Array.from({ length: cols }, (_, i) => row[i] ?? "")),
    originals = parsed.rows.map((row, r) => ({
      index: r,
      raw: parsed.spans[r] ? draft.text.slice(parsed.spans[r][0], parsed.spans[r][1]) : "",
      // 原行本来有几列：画面把每行补齐到等宽，但补齐只是显示的事，写回时不能凭空长出尾部的空列
      width: row.length,
      key: JSON.stringify(row)
    }));
  let colCount = cols;
  // 按行缓存序列化结果：每次按键只重算改到的那一行，不再每键把 800 行全量 JSON.stringify 一遍
  const rowEntry = r => {
    const row = rows[r],
      orig = originals[r];
    if (!orig) return { index: -1, text: serializeDelimitedRow(row, split) };
    let end = row.length;
    while (end > orig.width && row[end - 1] === "") end--;
    const cells = end === row.length ? row : row.slice(0, end);
    return {
      index: orig.index,
      text: orig.key === JSON.stringify(cells) ? orig.raw : serializeDelimitedRow(cells, split)
    };
  };
  let rowEntries = rows.map((_, r) => rowEntry(r));
  const flushEntries = (dirtyRow = -1, force = false) => {
    if (!force && !parsed.rows.length && rows.length === 1 && colCount === 1 && !rows[0][0]) {
      draft.text = "";
      return workPaintTabs();
    }
    if (dirtyRow >= 0 && dirtyRow < rows.length) rowEntries[dirtyRow] = rowEntry(dirtyRow);
    else rowEntries = rows.map((_, r) => rowEntry(r));
    // 逐条接回原文而不是 join("\n")：记录之间的物理空行、记录内的换行与原换行风格都留着
    draft.text = rebuildDelimited(source, parsed.spans, rowEntries, parsed.trailingNewline);
    workPaintTabs();
  };
  const syncText = (force = false) => flushEntries(-1, force);
  const render = (focusAt = null) => {
    const position = focusAt ? workCapturePosition() : workPositions.get(tab.path),
      head = rows[0]
        .map(
          (cell, c) =>
            `<th><div class="work-table-cell" contenteditable="plaintext-only" spellcheck="false" role="textbox" aria-label="${escapeHtml(t("编辑"))}" data-row="0" data-col="${c}">${escapeHtml(cell)}</div></th>`
        )
        .join(""),
      body = rows
        .slice(1)
        .map(
          (row, i) =>
            `<tr>${row
              .map(
                (cell, c) =>
                  `<td><div class="work-table-cell" contenteditable="plaintext-only" spellcheck="false" role="textbox" aria-label="${escapeHtml(t("编辑"))}" data-row="${i + 1}" data-col="${c}">${escapeHtml(cell)}</div></td>`
              )
              .join("")}</tr>`
        )
        .join("");
    const stage = workShowEditorFrame(
      tab,
      `<div class="file-viewer-text file-viewer-fit"><table class="file-viewer-table work-table-editor"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><div class="work-table-actions"><button type="button" data-table-action="add-row">+ ${t("添行")}</button><button type="button" data-table-action="add-col">+ ${t("添列")}</button><button type="button" data-table-action="del-row"${rows.length <= 1 ? " disabled" : ""}>${t("删行")}</button><button type="button" data-table-action="del-col"${colCount <= 1 ? " disabled" : ""}>${t("删列")}</button></div></div>`,
      trigger
    );
    const table = /** @type {HTMLTableElement} */ (stage.querySelector(".work-table-editor"));
    workBindTableGrid(table, { selector: ".work-table-cell", allowNewline: true });
    table.addEventListener("focusin", event => {
      const cell = /** @type {HTMLElement|null} */ (/** @type {Element} */ (event.target).closest(".work-table-cell"));
      if (!cell) return;
      // 点到页签按钮时格子已经失焦，记在这张表上，不靠切走那一刻的 activeElement。
      table.dataset.currentRow = cell.dataset.row;
      table.dataset.currentCol = cell.dataset.col;
    });
    table.addEventListener("paste", event => {
      const cell = /** @type {HTMLElement|null} */ (/** @type {Element} */ (event.target).closest(".work-table-cell"));
      if (!cell) return;
      event.preventDefault();
      const plain = /** @type {ClipboardEvent} */ (event).clipboardData?.getData("text/plain")?.replace(/\r\n/g, "\n") || "";
      if (plain && !document.execCommand?.("insertText", false, plain)) cell.textContent += plain;
    });
    table.addEventListener("input", event => {
      const cell = /** @type {HTMLElement|null} */ (/** @type {Element} */ (event.target).closest(".work-table-cell"));
      if (!cell) return;
      const r = Number(cell.dataset.row),
        c = Number(cell.dataset.col),
        val = workCellText(cell);
      if (rows[r]) rows[r][c] = val;
      flushEntries(r, true);
    });
    stage.querySelector(".work-table-actions")?.addEventListener("click", event => {
      const btn = /** @type {HTMLElement|null} */ (/** @type {Element} */ (event.target).closest("[data-table-action]"));
      if (!btn) return;
      const action = btn.dataset.tableAction,
        activeRow = Number(table.dataset.currentRow || 0),
        activeCol = Number(table.dataset.currentCol || 0);
      if (action === "add-row") {
        rows.push(Array(colCount).fill(""));
        originals.push(null);
        syncText(true);
        return render({ r: rows.length - 1, c: Math.min(activeCol, colCount - 1) });
      }
      if (action === "add-col") {
        colCount += 1;
        for (const row of rows) row.push("");
        // 列变了，每行都要重新序列化；但仍按原记录定位，记录之间的空行不吃掉
        originals.forEach((orig, r) => {
          if (!orig) return;
          orig.width = rows[r].length;
          orig.key = null;
        });
        syncText(true);
        return render({ r: Math.min(activeRow, rows.length - 1), c: colCount - 1 });
      }
      if (action === "del-row" && rows.length > 1) {
        const at = Math.min(activeRow, rows.length - 1);
        rows.splice(at, 1);
        originals.splice(at, 1);
        syncText(true);
        return render({ r: Math.min(at, rows.length - 1), c: Math.min(activeCol, colCount - 1) });
      }
      if (action === "del-col" && colCount > 1) {
        const at = Math.min(activeCol, colCount - 1);
        colCount -= 1;
        for (const row of rows) row.splice(at, 1);
        originals.forEach((orig, r) => {
          if (!orig) return;
          orig.width = rows[r].length;
          orig.key = null;
        });
        syncText(true);
        return render({ r: Math.min(activeRow, rows.length - 1), c: Math.min(at, colCount - 1) });
      }
    });
    const cell = focusAt || position?.grid;
    if (cell?.r != null && cell.c != null) {
      const target = /** @type {HTMLElement|null} */ (table.querySelector(`.work-table-cell[data-row="${cell.r}"][data-col="${cell.c}"]`));
      if (target) {
        if (focusAt || trigger) workMoveCellCaret(target);
        else {
          table.dataset.currentRow = target.dataset.row;
          table.dataset.currentCol = target.dataset.col;
        }
      }
    }
    workRestorePosition(position, "grid");
  };
  render();
}
function workRenderMarkdownInlineHtml(text) {
  if (!window.marked || !window.DOMPurify) return escapeHtml(text);
  try {
    return DOMPurify.sanitize(marked.parseInline(String(text || "")), PURIFY_OPTIONS);
  } catch {
    return escapeHtml(text);
  }
}
function workRenderMarkdownBlockHtml(tok, raw, hasLinks) {
  if (tok.type === "def") return `<div class="work-md-def">${escapeHtml(raw)}</div>`;
  if (!hasLinks || !window.marked || !window.DOMPurify) return renderMarkdown(raw);
  try {
    return DOMPurify.sanitize(marked.parser([tok]), PURIFY_OPTIONS);
  } catch {
    return renderMarkdown(raw);
  }
}
// 一格原文的竖线是不是转义出来的（前面连着奇数个反斜杠）
function tableRowEscaped(line, at) {
  let count = 0;
  for (let i = at - 1; i >= 0 && line[i] === "\\"; i--) count++;
  return count % 2 === 1;
}
// GFM 表格行里每一格在原文中的区间：掐掉首尾的竖线与两侧空白。
// 写回时只换改到的那一格——渲染只显示表头那么多列，原文里多出来的格不能被顺手丢掉。
function tableRowCells(line) {
  const cells = [];
  const span = (from, to) => {
    let start = from,
      end = to;
    while (start < end && (line[start] === " " || line[start] === "\t")) start++;
    while (end > start && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
    return { start, end, text: line.slice(start, end) };
  };
  let from = 0;
  while (from < line.length && (line[from] === " " || line[from] === "\t")) from++;
  if (line[from] === "|") from++;
  let to = line.length;
  while (to > from && (line[to - 1] === " " || line[to - 1] === "\t")) to--;
  if (to > from && line[to - 1] === "|" && !tableRowEscaped(line, to - 1)) to--;
  let start = from;
  for (let i = from; i < to; i++) {
    if (line[i] !== "|" || tableRowEscaped(line, i)) continue;
    cells.push(span(start, i));
    start = i + 1;
  }
  cells.push(span(start, to));
  return cells;
}
// 一格文字写回原文：竖线一律转义；前面已经连着反斜杠的照数补齐成偶数，不然读回来会被当成转义、吃掉这一格；
// 末尾落单的反斜杠同样成对写，免得它把这一格后面的竖线一起吃掉
function tableCellText(value) {
  const text = String(value ?? "");
  let out = "";
  for (const ch of text) {
    if (ch !== "|") {
      out += ch;
      continue;
    }
    let back = 0;
    while (out.endsWith("\\")) {
      out = out.slice(0, -1);
      back++;
    }
    out += "\\".repeat(back + (back % 2)) + "\\|";
  }
  let tail = 0;
  while (out.endsWith("\\")) {
    out = out.slice(0, -1);
    tail++;
  }
  return out + "\\".repeat(tail + (tail % 2)) || " ";
}
// 把一格的新文字放回这一行：原有的格只换这一格，别格原样；原文没有这一格（渲染时补齐出来的空格子）就在行尾补齐，
// 中间缺几格补几格——只补一格会把这一格挤到前面几列去
function replaceTableCell(line, cells, c, value) {
  const text = tableCellText(value);
  const cell = cells[c];
  if (cell) {
    const next = line.slice(0, cell.start) + text + line.slice(cell.end);
    return { line: next, cells: tableRowCells(next) };
  }
  const body = line.replace(/\s*$/, ""),
    tail = body.endsWith("|") && !tableRowEscaped(body, body.length - 1),
    pads = " |".repeat(Math.max(0, c - cells.length)),
    next = tail ? `${body}${pads} ${text} |` : `${body}${pads} | ${text}`;
  return { line: next, cells: tableRowCells(next) };
}
// 改 Markdown 表格里的一格，返回整块的新原文：只替换那一格（含需要时补出的一格），别的行、别格一字不动。
// 对不上原文（那一行不在块里）返回 null，调用处不写回。
function editMarkdownTableCell(text, r, c, value) {
  const lines = text.split("\n"),
    at = r === 0 ? 0 : r + 1;
  if (lines[at] === undefined) return null;
  return lines.map((line, i) => (i === at ? replaceTableCell(line, tableRowCells(line), c, value).line : line)).join("\n");
}
// 行内可编辑单元格共用接线：未聚焦时按显示态渲染，聚焦露出原值；拦回车/拖入、清洗控制字符、保留光标安放
/**
 * @param {HTMLElement} el
 * @param {{ getRaw: () => string, onInput: (value: string) => void, onBlur: () => void, hasRichContent?: () => boolean, fallbackAppend?: boolean }} opts
 */
function workBindInlineCell(el, { getRaw, onInput, onBlur, hasRichContent = () => false, fallbackAppend = false }) {
  el.contentEditable = "plaintext-only";
  el.spellcheck = false;
  el.setAttribute("role", "textbox");
  el.setAttribute("aria-label", t("编辑"));
  const showingRaw = () => el.textContent === getRaw() && !hasRichContent();
  el.addEventListener("focus", () => {
    const raw = getRaw();
    if (showingRaw()) return;
    el.textContent = raw;
    // 换掉原文本节点会把选区留在编辑格外；把插入点放回原值末尾。
    document.getSelection()?.collapse(el.firstChild || el, raw.length);
  });
  el.addEventListener("mousedown", event => {
    // 首次点显示态时由 focus 安放光标，不让浏览器再按旧文字的落点改写选区。
    if (event.button !== 0 || document.activeElement === el || showingRaw()) return;
    event.preventDefault();
    el.focus({ preventScroll: true });
  });
  el.addEventListener("beforeinput", event => {
    const input = /** @type {InputEvent} */ (event);
    if (["insertParagraph", "insertLineBreak", "insertFromDrop"].includes(input.inputType)) input.preventDefault();
  });
  el.addEventListener("paste", event => {
    event.preventDefault();
    const value = /** @type {ClipboardEvent} */ (event).clipboardData?.getData("text/plain").replace(/[\u0000-\u001f]/g, " ");
    if (value && !document.execCommand?.("insertText", false, value) && fallbackAppend) el.textContent += value;
  });
  el.addEventListener("input", () => {
    const val = el.textContent.replace(/[\u0000-\u001f]/g, " ");
    if (val !== el.textContent) el.textContent = val;
    onInput(val);
  });
  el.addEventListener("blur", onBlur);
}

function workRenderMarkdownEditor(tab, draft, trigger = null) {
  if (!window.marked) return workRenderTextEditor(tab, draft, trigger);
  const tokens = marked.lexer(draft.text);
  if (tokens.length > 400) return workRenderTextEditor(tab, draft, trigger, t("内容较多，已切换源码编辑"));
  const hasLinks = !!Object.keys(tokens.links || {}).length,
    blocks = [];
  // 每个块的源码区间要在原文里找出来，不能拿各块 raw 的长度一路累加：lexer 会丢掉重复的链接定义（[a]: … 只留第一条），
  // 被丢的那行仍占着原文，累加出来的位置就整体前移，编辑后面的块会切到定义行、写回时把没动过的原文写坏。
  // 按 raw 在原文中从上一次的位置往后找，找不到可信区间就退回「源」，不拿渲染 token 猜坐标。
  let offset = 0;
  for (const tok of tokens) {
    const at = draft.text.indexOf(tok.raw, offset);
    if (at < 0) return workRenderTextEditor(tab, draft, trigger, t("未能对齐原文，已切换源码编辑"));
    offset = at + tok.raw.length;
    if (tok.type === "space") continue;
    const raw = tok.raw.replace(/\n+$/, ""),
      start = at;
    blocks.push({ start, end: start + raw.length, raw, tok });
  }
  const html = `<div class="file-viewer-text markdown work-md-editor">${blocks
    .map(
      (b, i) =>
        `<div class="work-md-block" data-md-block="${i}" data-md-start="${b.start}" data-md-end="${b.end}" data-md-type="${escapeHtml(b.tok.type)}" tabindex="-1">${workRenderMarkdownBlockHtml(b.tok, b.raw, hasLinks)}</div>`
    )
    .join("")}<button type="button" class="work-md-append" data-md-append>${t("继续写作…")}</button></div>`;
  const stage = workShowEditorFrame(tab, html, trigger),
    root = /** @type {HTMLElement} */ (stage.querySelector(".work-md-editor"));
  renderEnhancements(root);
  const shiftAfter = (el, delta) => {
    if (!delta) return;
    let passed = false;
    for (const node of root.querySelectorAll(".work-md-block")) {
      const b = /** @type {HTMLElement} */ (node);
      if (b === el) {
        b.dataset.mdEnd = String(Number(b.dataset.mdEnd) + delta);
        passed = true;
        continue;
      }
      if (!passed) continue;
      b.dataset.mdStart = String(Number(b.dataset.mdStart) + delta);
      b.dataset.mdEnd = String(Number(b.dataset.mdEnd) + delta);
    }
  };
  const bindMdTable = (block, tok) => {
    const table = block.querySelector("table");
    if (!table || tok.type !== "table") return;
    const matrix = [tok.header.map(c => c.text), ...tok.rows.map(r => r.map(c => c.text))],
      rows = [...table.querySelectorAll("tr")];
    rows.forEach((tr, r) => {
      [...tr.children].forEach((cellEl, c) => {
        const cell = /** @type {HTMLElement} */ (cellEl);
        if (!cell.matches("th, td") || !matrix[r]) return;
        cell.classList.add("work-md-cell");
        workBindInlineCell(cell, {
          getRaw: () => matrix[r][c] ?? "",
          hasRichContent: () => !!cell.querySelector("*"),
          fallbackAppend: true,
          onInput(val) {
            const s = Number(block.dataset.mdStart),
              e = Number(block.dataset.mdEnd),
              // 只换这一格：整表从显示矩阵重建会把表头之外多出来的格、别格的行内格式一并抹掉
              nextRaw = editMarkdownTableCell(draft.text.slice(s, e), r, c, val);
            if (nextRaw == null) return;
            matrix[r][c] = val;
            draft.text = draft.text.slice(0, s) + nextRaw + draft.text.slice(e);
            shiftAfter(block, nextRaw.length - (e - s));
            workPaintTabs();
          },
          onBlur() {
            cell.innerHTML = workRenderMarkdownInlineHtml(matrix[r][c] ?? "");
          }
        });
      });
    });
    workBindTableGrid(table, { selector: ".work-md-cell" });
  };
  const mdBlocks = root.querySelectorAll(".work-md-block");
  blocks.forEach((b, i) => {
    if (b.tok.type === "table") bindMdTable(mdBlocks[i], b.tok);
  });
  const openBlock = (block, { initialValue = /** @type {string|undefined} */ (undefined), appendMode = false, focus = true } = {}) => {
    if (!block || block.querySelector(".work-md-inline")) return;
    const start = Number(block.dataset.mdStart),
      end = Number(block.dataset.mdEnd),
      raw = initialValue ?? draft.text.slice(start, end);
    let prefix = "";
    block.classList.add("editing");
    block.innerHTML = `<textarea class="work-md-inline" spellcheck="false" aria-label="${escapeHtml(t("编辑"))}"></textarea>`;
    const textarea = /** @type {HTMLTextAreaElement} */ (block.querySelector(".work-md-inline"));
    textarea.value = raw;
    workBindTextArea(
      textarea,
      value => {
        if (appendMode && !prefix && value) {
          const before = draft.text.slice(0, Number(block.dataset.mdStart));
          prefix = before ? (before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n") : "";
          if (prefix) {
            draft.text = before + prefix + draft.text.slice(Number(block.dataset.mdStart));
            block.dataset.mdStart = String(Number(block.dataset.mdStart) + prefix.length);
            block.dataset.mdEnd = String(Number(block.dataset.mdEnd) + prefix.length);
          }
        }
        const s = Number(block.dataset.mdStart),
          e = Number(block.dataset.mdEnd);
        draft.text = draft.text.slice(0, s) + value + draft.text.slice(e);
        shiftAfter(block, value.length - (e - s));
        workPaintTabs();
      },
      { indent: true }
    );
    textarea.addEventListener("blur", () => {
      const s = Number(block.dataset.mdStart),
        e = Number(block.dataset.mdEnd),
        val = draft.text.slice(s, e);
      block.classList.remove("editing");
      if (!val.trim()) {
        if (appendMode) return block.remove();
        setTimeout(() => {
          if (root.isConnected && !root.querySelector(".work-md-inline, .work-md-cell:focus")) {
            workRememberPosition();
            workRenderMarkdownEditor(tab, draft);
          }
        }, 0);
        return;
      }
      const sub = marked.lexer(val).filter(item => item.type !== "space");
      if (sub.length === 1 && sub[0].type !== "table" && !hasLinks) {
        block.dataset.mdType = sub[0].type;
        block.innerHTML = workRenderMarkdownBlockHtml(sub[0], val, false);
        renderEnhancements(block);
      } else {
        setTimeout(() => {
          if (root.isConnected && !root.querySelector(".work-md-inline, .work-md-cell:focus")) {
            workRememberPosition();
            workRenderMarkdownEditor(tab, draft);
          }
        }, 0);
      }
    });
    if (focus) textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };
  root.addEventListener("click", event => {
    const target = /** @type {Element} */ (event.target);
    if (target.closest("[data-copy-code], .work-md-cell, .work-md-inline")) return;
    if (target.closest("[data-md-append]")) {
      const block = document.createElement("div");
      block.className = "work-md-block";
      block.dataset.mdStart = String(draft.text.length);
      block.dataset.mdEnd = String(draft.text.length);
      block.tabIndex = -1;
      root.querySelector("[data-md-append]")?.before(block);
      return openBlock(block, { initialValue: "", appendMode: true });
    }
    const block = /** @type {HTMLElement|null} */ (target.closest(".work-md-block"));
    if (!block || block.dataset.mdType === "table") return;
    if (target.closest("a")) event.preventDefault();
    openBlock(block);
  });
  if (!blocks.length) {
    const block = document.createElement("div");
    block.className = "work-md-block";
    block.dataset.mdStart = "0";
    block.dataset.mdEnd = "0";
    block.tabIndex = -1;
    root.querySelector("[data-md-append]")?.before(block);
    openBlock(block, { initialValue: "", appendMode: true, focus: !!trigger });
  }
  workRestorePosition(workPositions.get(tab.path));
}
// 一段 JSON 里的数字能不能原样转成 JS 数：大整数、长小数一转就变，整份 parse 再 stringify 会把没动过的值也改写。
// 只扫字符串之外的数字；写成 1.0、1e3 这类转不回原样的也算「不能」
function jsonNumbersExact(text) {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      for (i += 1; i < text.length; i++) {
        if (text[i] === "\\") i += 1;
        else if (text[i] === '"') break;
      }
      continue;
    }
    if (ch !== "-" && !(ch >= "0" && ch <= "9")) continue;
    let end = i + 1;
    while (end < text.length && /[0-9eE+.\-]/.test(text[end])) end++;
    const raw = text.slice(i, end);
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) continue;
    i = end - 1;
    if (/^-?\d+$/.test(raw)) {
      // -0 一转就成了 0：JSON 里存不住它的符号，整份 parse 再 stringify 会悄悄改写
      if (raw === "-0") return false;
      try {
        if (BigInt(raw) !== BigInt(Number(raw))) return false;
      } catch {
        return false;
      }
    } else if (String(Number(raw)) !== raw) return false;
  }
  return true;
}
function workRenderNotebookEditor(tab, draft, trigger = null) {
  let book;
  try {
    book = JSON.parse(draft.text);
  } catch {
    return workRenderTextEditor(tab, draft, trigger);
  }
  if (!book || typeof book !== "object" || !Array.isArray(book.cells) || book.cells.length > 200) {
    return workRenderTextEditor(tab, draft, trigger);
  }
  // 整份 parse 再 stringify 会把没动过的数字重新写一遍：大整数一转就少一截。保不了真就只给源码编辑
  if (!jsonNumbersExact(draft.text))
    return workRenderTextEditor(tab, draft, trigger, t("笔记本里有 JS 不能精确表示的数字，已切换源码编辑"));
  const indentMatch = /\n([ \t]+)"cells"/.exec(draft.text),
    indent = indentMatch ? indentMatch[1] : 1,
    trailing = /\n$/.test(draft.text) ? "\n" : "";
  const body = book.cells
    .map((cell, i) => {
      if (cell.cell_type !== "markdown" && cell.cell_type !== "code") return "";
      const code = cell.cell_type === "code",
        outputs = code ? ipynbOutputs(cell.outputs) : "";
      return `<div class="work-ipynb-block" data-ipynb-cell="${i}"><div class="work-ipynb-head"><span>${code ? t("代码") : "Markdown"}${cell.execution_count != null ? ` [${cell.execution_count}]` : ""}</span></div><textarea class="work-ipynb-cell${code ? " code" : ""}" spellcheck="false" aria-label="${escapeHtml(t("编辑"))}"></textarea>${outputs ? `<div class="work-ipynb-out">${renderMarkdown(outputs)}</div>` : ""}</div>`;
    })
    .join("");
  const stage = workShowEditorFrame(
    tab,
    `<div class="file-viewer-text markdown work-ipynb-editor">${body || `<p class="file-viewer-note">${escapeHtml(t("空文件"))}</p>`}</div>`,
    trigger
  );
  renderEnhancements(stage);
  for (const block of stage.querySelectorAll("[data-ipynb-cell]")) {
    const i = Number(/** @type {HTMLElement} */ (block).dataset.ipynbCell),
      cell = book.cells[i],
      wasArray = Array.isArray(cell.source),
      textarea = /** @type {HTMLTextAreaElement} */ (block.querySelector(".work-ipynb-cell"));
    textarea.value = wasArray ? cell.source.join("") : String(cell.source || "");
    workBindTextArea(
      textarea,
      value => {
        cell.source = wasArray ? (value ? value.match(/[^\n]*\n|[^\n]+$/g) || [] : []) : value;
        draft.text = JSON.stringify(book, null, indent) + trailing;
        workPaintTabs();
      },
      { indent: cell.cell_type === "code" }
    );
  }
  workRestorePosition(workPositions.get(tab.path));
}
function workRenderEditor(tab, trigger = null) {
  const draft = workDrafts.get(tab.path);
  if (!draft) return;
  if (draft.office) {
    const values = JSON.parse(draft.text),
      original = JSON.parse(draft.office.original),
      preview = draft.office.preview,
      position = workPositions.get(tab.path) || draft.office.position;
    showInFileViewer(tab.path.split("/").pop(), preview.html, trigger, t("览"), "stage");
    viewerSource = { file: tab.path };
    $("#fileViewerOpen").classList.remove("hidden");
    const stage = $("#fileViewerStage"),
      note = stage.querySelector(".file-viewer-note");
    if (note) {
      $("#fileViewerNote").textContent = note.getAttribute("data-head") || "";
      note.classList.add("moved");
    }
    for (const field of stage.querySelectorAll("[data-office-field]")) {
      const el = /** @type {HTMLElement} */ (field),
        group = preview.groups[Number(el.dataset.officeField)],
        raw = () => group.indices.map(i => values[i]).join(""),
        initial = group.indices.map(i => original[i]).join(""),
        display = () => (raw() === initial ? group.shown : group.format ? group.format(raw()) : raw());
      el.textContent = display();
      // 单元格日期、百分比等在未聚焦时仍照格式显示，聚焦才露出原值。
      workBindInlineCell(el, {
        getRaw: raw,
        onInput(text) {
          if (text === raw()) return;
          officeInlineValues(group.indices, original, text).forEach((value, i) => (values[group.indices[i]] = value));
          draft.text = JSON.stringify(values);
          workPaintTabs();
        },
        onBlur() {
          if (el.textContent !== display()) el.textContent = display();
        }
      });
    }
    for (const sheetTable of stage.querySelectorAll(".viewer-sheet table")) {
      workBindTableGrid(/** @type {HTMLTableElement} */ (sheetTable), { selector: "[data-office-field]" });
    }
    renderEnhancements(stage);
    workRestorePosition(position);
    return;
  }
  const kind = fileKind(tab.path).view,
    ext = fileExtension(tab.path);
  if (!tab.raw) {
    if (kind === "table") return workRenderTableEditor(tab, draft, trigger);
    if (kind === "markdown") return workRenderMarkdownEditor(tab, draft, trigger);
    if (ext === "ipynb") return workRenderNotebookEditor(tab, draft, trigger);
    if (kind === "html") return void openFileViewer({ file: tab.path }, "", trigger, "stage", false, draft.text);
  }
  workRenderTextEditor(tab, draft, trigger);
}
function workCapturePosition() {
  const stage = $("#fileViewerStage");
  if (!stage) return null;
  const sheet = stage.querySelector("[data-viewer-tab].active"),
    panel = stage.querySelector(".viewer-sheet:not(.hidden)") || stage.querySelector(".file-viewer-fit");
  const scroll = {
      top: stage.scrollTop,
      left: stage.scrollLeft,
      sheet: sheet?.getAttribute("data-viewer-tab"),
      sheetLeft: panel?.scrollLeft || 0
    },
    input = /** @type {HTMLTextAreaElement|null} */ (stage.querySelector(".work-file-editor")),
    table = /** @type {HTMLTableElement|null} */ (stage.querySelector(".work-table-editor"));
  return {
    ...scroll,
    text: input && { ...scroll, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection },
    grid: table && { ...scroll, r: table.dataset.currentRow, c: table.dataset.currentCol },
    preview: !input && !table ? scroll : null
  };
}
function workRememberPosition() {
  const tab = work.tabs[work.active];
  if (!tab) return;
  if (tab.diff) {
    // 临时签可能已经被顶替；对照只认画它的那张签，不与同路径的文件或下一答共用。
    const stage = $("#fileViewerStage");
    if (viewerHost === "stage" && stage?._workDiffTab === tab && stage._workDiffHtml != null)
      tab.diffPosition = { top: stage.scrollTop, left: stage.scrollLeft };
    return;
  }
  if (!workViewingTarget().same || viewerPendingLoad?.revision === viewerRevision || $("#fileViewerStage .change-diff")) return;
  const pos = workCapturePosition();
  if (!pos) return;
  // 览、源、表各留自己的位置。首次换面借用上一面的滚距，不用短预览截过的滚距覆盖长稿。
  const previous = workPositions.get(tab.path);
  pos.text ??= previous?.text;
  pos.grid ??= previous?.grid;
  pos.preview ??= previous?.preview;
  workPositions.set(tab.path, pos);
  const draft = workDrafts.get(tab.path);
  if (draft?.office && $("#fileViewerStage [data-office-field]")) draft.office.position = pos;
}
function workRestorePosition(position, view = "preview") {
  if (!position) return;
  const stage = $("#fileViewerStage");
  if (!stage) return;
  position = position[view] || position;
  if (position.sheet != null) stage.querySelector(`[data-viewer-tab="${CSS.escape(position.sheet)}"]`)?.click();
  const panel = stage.querySelector(".viewer-sheet:not(.hidden)") || stage.querySelector(".file-viewer-fit");
  if (panel) panel.scrollLeft = position.sheetLeft;
  stage.scrollTop = position.top;
  stage.scrollLeft = position.left;
}
async function workToggleEditor(path = "") {
  const tab = work.tabs[work.active];
  if (!workCanEdit(tab)) return;
  // 借看的回包可能迟到：只对点它时的那一份进编辑，期间切到了别处就作罢
  if (path && workPathKey(tab.path) !== workPathKey(path)) return;
  const draft = workDrafts.get(tab.path);
  if (!draft && workMovePending(tab.path)) return toast(t("路径正在改名，请稍候"));
  if (draft) {
    if (draft.saving) return;
    if (!(await workLeaveDraft(tab))) return;
    if (work.tabs[work.active] !== tab || workDrafts.get(tab.path) !== draft || draft.saving) return;
    workRememberPosition();
    workDrafts.delete(tab.path);
    await workActivate(work.active);
    return;
  }
  const scope = { workdir: work.root, path: tab.path, roam: false },
    rootRev = work.rootRev,
    focus = document.activeElement,
    revision = viewerRevision;
  // 改名会原地改页签的 path，同一张签不等于同一份读取请求。借看别件也不一定换签。
  // 只为当时的路径、根与预览装编辑稿，否则旧 scope 会让新名字下的稿一直保存失败。
  const stillOpening = () =>
    work.open &&
    work.rootRev === rootRev &&
    work.root === scope.workdir &&
    viewerRevision === revision &&
    work.tabs[work.active] === tab &&
    tab.path === scope.path &&
    !workMovePending(scope.path) &&
    !workDrafts.has(scope.path);
  try {
    const extension = fileExtension(tab.path),
      office = ["docx", "xlsx", "odt", "ods"].includes(extension);
    const data = await bridge("/api/work/read", { ...scope, editor: office ? "office" : true }, AbortSignal.timeout(8000));
    if (!stillOpening()) return;
    if (typeof data.sig !== "string" || !data.sig) throw Error(t("取回失败"));
    workRememberPosition();
    if (office) {
      const { fields } = officeEditorModel(data.parts, extension),
        text = JSON.stringify(fields.map(field => field.value)),
        reader = await viewerReader({ file: tab.path }),
        preview = await officeInlinePreview(reader, tab.path.split("/").pop(), data.parts, extension, fields);
      if (!stillOpening() || viewerHost !== "stage") return;
      const position = workPositions.get(tab.path) || workCapturePosition();
      workDrafts.set(tab.path, {
        scope,
        base: text,
        text,
        sig: data.sig,
        saving: false,
        office: { parts: data.parts, extension, original: text, preview, position }
      });
    } else {
      if (typeof data.text !== "string") throw Error(t("取回失败"));
      if (fileKind(tab.path).view === "html") tab.raw = true;
      workDrafts.set(tab.path, { scope, base: data.text, text: data.text, sig: data.sig, saving: false });
    }
    tab.pinned = true;
    // 取稿期间可能已经点进终端或对话框；迟到的回执可以装稿，不能把焦点夺回来。
    const resume =
      document.activeElement === focus && (focus === document.body || focus?.matches?.("[data-work-edit], [data-work-edit-borrowed]"));
    workActivate(work.active, resume ? focus : null);
  } catch (error) {
    if (stillOpening()) toast(t`打开失败：${errorDetail(error, 120)}`);
  }
}
// 有未存的稿要离开（退出编辑、叉掉页签）：问「存还是弃」——点别处即留下接着改。
// 存不成的（原件已被别人改过、桥接报错）就当没离开，稿仍在。
/** @param {any} tab @returns {Promise<boolean>} 可以离开吗 */
async function workLeaveDraft(tab) {
  if (!tab || !workDirty(tab.path)) return true;
  const path = tab.path,
    draft = workDrafts.get(path),
    dir = workTabDirs()[work.tabs.indexOf(tab)],
    name = slashed(path).split("/").pop();
  const answer = await askConfirm({
    title: t("先存下改动？"),
    body: t`「${dir ? joinFile(dir, name) : name}」有未保存的改动，弃了就没了。`,
    ok: t("保存"),
    danger: false,
    cancel: t("放弃"),
    cancelDanger: true,
    cancelValue: "discard"
  });
  if (!work.tabs.includes(tab) || tab.path !== path || workDrafts.get(path) !== draft) return false;
  if (answer === "discard") return true;
  if (answer !== true) return false;
  await workSaveEditor(tab);
  return !workDirty(tab.path);
}
// 冲突（原件在编辑期间被改过）：保存照旧不放宽覆盖，但得给出口，不然稿在手里、新版看不见、也拿不走。
// 两条路：并排对照磁盘上的新版，或把草稿复制走。两个都不是覆盖，原文件一个字节不动。
/** @param {any} tab @param {any} draft @param {{ missing?: boolean }} [data] */
async function workStaleExit(tab, draft, data = {}) {
  // 原件已经被外面删掉：这不是「被改过」。写回去会凭空造出一个人已经删掉的文件，对照两版也无从取回，
  // 所以照实说，只留走得通的那条既有出路——把草稿复制走（办公文档的草稿是一组字段值，只能留在页签上）
  if (data.missing) {
    if (draft.office) {
      toast(t("原文件已不在了，未写入；草稿还在这一页签上"));
      return;
    }
    const keep = await askConfirm({
      title: t("原文件已不在了"),
      body: t("磁盘上找不到这一份，草稿没有写出去。可以先把草稿复制走。"),
      ok: t("复制草稿"),
      cancel: t("留着草稿"),
      danger: false
    });
    if (keep === true) await copyAndSay(draft.text, { ok: t("草稿已复制"), fail: t("复制失败，草稿还在") });
    return;
  }
  if (draft.office) {
    // 办公文档的草稿是一组字段值，没法摊成两边对照的红绿；指一条能走到新版的路
    toast(t("原文件已被修改，未覆盖；草稿还在，关掉这一页签时选「放弃」再打开即载入新版"));
    return;
  }
  const answer = await askConfirm({
    title: t("原文件已被修改"),
    body: t("未覆盖磁盘上的新版。可以对照两版，也可以把草稿复制走。"),
    ok: t("对照两版"),
    cancel: t("复制草稿"),
    cancelValue: "copy",
    danger: false
  });
  if (answer === "copy") {
    // 报成「已复制」而实际没进剪贴板最坏：人正照着这句话把稿弃了。失败那句沿用这一处的说法（稿还在）
    await copyAndSay(draft.text, { ok: t("草稿已复制"), fail: t("复制失败，草稿还在") });
    return;
  }
  if (answer !== true) return;
  const from = work.tabs[work.active],
    navigation = workTabNavigation,
    revision = viewerRevision;
  // 同签内借看别件也换了画面，不一定经过 workActivate。
  const stayed = () => workTabNavigation === navigation && viewerRevision === revision && work.tabs[work.active] === from;
  let disk;
  try {
    disk = await bridge("/api/work/read", { ...draft.scope, editor: true }, AbortSignal.timeout(8000));
  } catch (error) {
    if (!stayed()) return;
    toast(t`读取磁盘版本失败：${errorDetail(error, 120)}`);
    return;
  }
  if (!stayed()) return;
  if (typeof disk.text !== "string") return void toast(t("取回失败"));
  // 当前不必是这一张：在 B 页签上点 A 的保存朱点，就在 B 上走到这里。先把 A 拨到当前再摊对照——
  // 照「不是当前就丢」的校验，弹层应了「对照两版」却什么也不出来，人只能再点一次、再撞同一个坑
  const at = work.tabs.indexOf(tab);
  if (at < 0 || !work.open || workDrafts.get(tab.path) !== draft) return;
  if (work.active !== at) workActivate(at);
  else workRememberPosition();
  const diff = splitDiffHtml(disk.text, draft.text, { limit: 2000 });
  workShowEditorFrame(
    tab,
    `<div class="file-viewer-text change-diff"><div class="work-diff-head"><span>${t("磁盘上的新版")}</span><span>${t("你的草稿")}</span></div><div class="tool-diff">${diff.html}</div><div class="work-table-actions"><button type="button" data-work-stale="edit">${t("回到编辑")}</button><button type="button" data-work-stale="load">${t("放弃草稿，载入新版")}</button></div></div>`,
    null,
    t("与磁盘上的新版对照")
  );
}
/** 对照页上那两枚：回编辑器，或弃稿载入新版。 @param {"edit"|"load"} action */
async function workStaleAction(action) {
  const tab = work.tabs[work.active],
    draft = tab && workDrafts.get(tab.path);
  if (!tab || !draft || draft.office) return;
  if (action === "edit") return workRenderEditor(tab, document.activeElement);
  const answer = await askConfirm({
    title: t("放弃草稿，载入新版？"),
    body: t("磁盘上的新版将替换这一份编辑稿，草稿就没了。"),
    ok: t("载入"),
    cancel: t("取消"),
    danger: true
  });
  if (answer !== true) return;
  const path = tab.path,
    text = draft.text,
    sig = draft.sig,
    live = () => work.open && work.tabs[work.active] === tab && tab.path === path && workDrafts.get(path) === draft;
  if (!live() || draft.saving) return;
  workRememberPosition();
  // 读不出新版就回到编辑；预览真正换成新版之后才弃稿，不再额外读第二次。
  const revision = viewerRevision + 1;
  const loaded = await openFileViewer({ file: path }, "", null, "stage", tab.raw);
  if (!live() || viewerRevision !== revision || draft.text !== text || draft.sig !== sig || draft.saving) return;
  if (!loaded) {
    workRenderEditor(tab);
    toast(t("取回失败"));
    return;
  }
  workDrafts.delete(path);
  workPaintTabs();
  if (workViewingTarget().same) workRestorePosition(workPositions.get(path));
}
async function workSaveEditor(tab) {
  const draft = tab && workDrafts.get(tab.path);
  if (!draft || draft.saving || !workDirty(tab.path)) return;
  if (workMovePending(tab.path)) return toast(t("路径正在改名，请稍候"));
  const text = draft.text,
    // 这一趟照开始时的路径与指纹发：中途改了名，回执对应的是旧路，不能拿它去改新名下的基准
    scope = { ...draft.scope },
    seen = draft.sig;
  draft.saving = true;
  // 记下真正提交出去的那一份：回执到之前输入改回去，未结清的仍是这一份。
  draft.sent = text;
  try {
    const data = await bridge(
      "/api/work/write",
      {
        ...scope,
        seen,
        ...(draft.office
          ? { editor: "office", parts: officeEditorChanges(draft.office.parts, draft.office.extension, JSON.parse(text)) }
          : { editor: true, content: text })
      },
      AbortSignal.timeout(30000)
    );
    if (data.stale) {
      // 覆盖保护不动，但不能只报一句就把人关在死局里：稿在手里，既看不到磁盘上的新版，也带不走。
      // 给两条出路——对照两版，或把草稿复制走；点别处仍是接着改，稿不动。
      // 原件已经被外面删掉时说法与出路都不同（见 workStaleExit）
      await workStaleExit(tab, draft, data);
      return;
    }
    if (typeof data.sig !== "string" || !data.sig) throw Error(t("保存失败"));
    // 保存途中这一份改了名：内容已经写到旧路（或旧路已被移走），新名下的指纹此刻还不知道，
    // 别把旧路的回执记到新名字上；稿仍是脏的，再存一次就照新路径重发。
    if (draft.scope.path !== scope.path) return;
    draft.sig = data.sig;
    draft.base = text;
    workPaintTabs();
    if (work.open) void workRefresh();
  } catch (error) {
    toast(t`保存失败：${errorDetail(error, 120)}`);
  } finally {
    draft.saving = false;
    delete draft.sent;
  }
}
