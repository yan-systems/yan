// 言 · 文件 · 预览：卷宗与附件的悬浮预览（图看画、文看字、表看格、网页进沙箱、PDF 交给浏览器、音视频就地放；都不必先下载）
// 本文件是 support.js 的一段，由桥接按文件名顺序拼进同一个闭包；无需模块系统
// 预览器看两种来源：磁盘卷宗（走桥接取回）与对话里的附件（就在这个浏览器里）。同一种文件，不论从哪儿来，看法一样——
// 自己上传的 CSV、PDF、Markdown 点开就该是看，而不是把刚发出去的东西再下载一遍。
// viewerSource 记着当前看的是哪一件：{ file } 是本机的一件（卷宗或别处目录里的），{ attachmentId } 是附件，{ skillDir, skillPath } 是技能带的一件（设置 → 技能里点开）
let viewerRevision = 0,
  viewerSource = null,
  viewerDiskVersion = null,
  viewerPendingLoad = null,
  viewerReturnFocus = null,
  viewerObjectUrls = [],
  viewerHtmlPreview = "";
// 关了浮层，焦点交还给点开它的那一件；键盘移到那儿打开的才照旧露焦点框。鼠标点开的、哪怕按 Esc 关，也不露——
// 浏览器见了按键就当键盘在那儿，正文里那一叠会以为有人移到上头，一直斜开着
/** @param {Element|null} el */
const focusReturn = el => (el ? { el, visible: el.matches(":focus-visible") } : null);
/** @param {{ el: Element, visible: boolean } | null} target */
function returnFocus(target) {
  if (target?.el.isConnected) target.el.focus({ focusVisible: target.visible });
}
function viewerBlobUrl(blob) {
  const url = URL.createObjectURL(blob);
  viewerObjectUrls.push(url);
  return url;
}
function closeWorkspaceHtmlPreview(id) {
  void fetch("/api/work/html-preview/close", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
    keepalive: true
  }).catch(() => {});
}
// 本机网页在这个框里跑：它有自己的来源（桥接当场起的那个本机端口），下面的许可就够它当一张网页用——
// 脚本、表单、弹窗（alert 之类）、新窗口、下载、指针锁定。不给 allow-top-navigation：网页不能把言整个换掉。
// allow-same-origin 在这儿是安全的：框里的来源与言不同源，拿不到言的 DOM、存储与接口（见 server/work/preview.js）。
const WORK_HTML_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock";
// 那一份地址须与言不同源：同一个来源上开 allow-same-origin，等于把言的存储与接口交给网页。
// 正常时它是另一个端口；万一拿到的是本站地址（尚未重启的旧桥接、或哪一处写回同源），退回只给脚本。
const htmlPreviewSandbox = url => (new URL(url, location.href).origin === location.origin ? "allow-scripts" : WORK_HTML_SANDBOX);
function revokeViewerUrls() {
  globalThis.CSS?.highlights?.delete("yan-file-lines");
  for (const url of viewerObjectUrls) URL.revokeObjectURL(url);
  viewerObjectUrls = [];
  if (viewerHtmlPreview) closeWorkspaceHtmlPreview(viewerHtmlPreview);
  viewerHtmlPreview = "";
}
/** 取一件东西的三种读法：直链（图、PDF、音视频交给浏览器）、正文、字节。
 * 卷宗与落了盘的附件都走桥接的同源地址——页面的 CSP 只许同源的框架与媒体，blob: 的 PDF 会被挡；
 * 原件只暂存在浏览器里（桥接中途断过、还没推进目录）时，才就地造 blob 地址 */
// 预览只用得着开头一段：取正文时按字节要一截（Range），不把几百 MB 的日志整份取回页面再切
const VIEWER_TEXT_CHARS = 200000;
// 截到的字节可能落在半个字上：退到没写完的 UTF-8 序列之前。只给真取了一截的那回用；
// 取全的照原样解，否则 GBK/GB18030 的末字节会被当成半个 UTF-8 切掉
/** @param {Uint8Array} bytes */
function trimIncomplete(bytes) {
  let end = bytes.length;
  for (let back = 1; back <= 4 && end - back >= 0; back++) {
    const byte = bytes[end - back];
    if ((byte & 0xc0) === 0x80) continue;
    const need = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    if (need > back) end -= back;
    break;
  }
  return bytes.subarray(0, end);
}
/** @param {string} url @param {{ extracted?: string | (() => Promise<string>), stamp?: string }} [options] extracted：原件取不到时能退回的那份抽出来的正文；stamp：原件的修改时刻与大小 */
function urlReader(url, { extracted = "", stamp = "" } = {}) {
  let viewedStamp = stamp;
  const fetched = async (range = "") => {
    const response = await fetch(url, { headers: range ? { Range: range } : undefined, signal: AbortSignal.timeout(60000) });
    // 空文件没有可取的字节：只认限量正文请求实际收到的 416 和零长度，不拿先前的 HEAD 判空。
    if (!response.ok && !(range && response.status === 416 && response.headers.get("content-range") === "bytes */0"))
      throw Error(t("取回失败"));
    // 盘上可能在 HEAD 与正文 GET 之间再写过。优先用正文回包的 ETag，没带才沿用 HEAD。
    viewedStamp = response.headers.get("etag") || stamp;
    return response;
  };
  return {
    url: () => url,
    // limit 给了就只取一段（多一个字，用来判断后面还有没有）
    text: async (limit = 0) => {
      const response = await fetched(limit ? `bytes=0-${limit * 4 + 3}` : ""),
        buffer = await response.arrayBuffer();
      if (response.status === 416) return "";
      if (!limit) return decodeTextBytes(buffer);
      const bytes = new Uint8Array(buffer),
        // Content-Range 报的整份有多大；没这道头（服务器不认 Range）、或这一截已到末尾，就是取全了
        total = Number(/\/(\d+)\s*$/.exec(response.headers.get("content-range") || "")?.[1] || 0);
      // 取全了原样解；真截断的才补尾巴——先按 UTF-8 退掉半个字，再收掉解不出的替换字符
      // （GBK/GB18030 的半个字落在末尾时会解成 U+FFFD）
      const text = total > bytes.length ? decodeTextBytes(trimIncomplete(bytes)).replace(/\uFFFD+$/, "") : decodeTextBytes(bytes);
      return text.length > limit ? text.slice(0, limit + 1) : text;
    },
    blob: async () => (await fetched()).blob(),
    extracted,
    stamp,
    get viewedStamp() {
      return viewedStamp;
    }
  };
}
// 技能带的一件：桥接直取原件
function skillFileUrl(source, download = false) {
  return `/api/skills/raw?dir=${encodeURIComponent(source.skillDir)}&path=${encodeURIComponent(source.skillPath)}${download ? "&download=1" : ""}`;
}
// 抽过的正文留几份（按「修改时刻 + 大小」核，改过的不算）：同一份文档开开关关，不必每回重抽
const docTextCache = new Map(),
  DOC_TEXT_CACHE_MAX = 6;
// 原件的「这一份」记号：优先用桥接回的 ETag（带毫秒），其次「修改时刻 + 大小」。
// 只有后两者时秒级不够——同一秒里改成长短一样的内容就看不出来，抽过的旧正文会再拿出来用。都取不到给空串，那份不进缓存、宁可重抽
function stampFromHead(head) {
  if (!head?.ok) return "";
  const etag = head.headers.get("etag"),
    modified = head.headers.get("last-modified"),
    size = head.headers.get("content-length");
  return etag || (modified && size !== null ? `${modified}|${size}` : "");
}
async function stampOf(url) {
  const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) }).catch(() => null);
  return stampFromHead(head);
}
function htmlPreviewFile(file, root = "") {
  file = slashed(file);
  return { file, root: root && relInside(root, file) ? root : fileHome(file) };
}
async function viewerReader(source, draftText = null) {
  if (source.file) {
    const url = localFileUrl(source.file),
      reader = urlReader(url, { stamp: draftText == null ? await stampOf(url) : "" });
    return draftText == null ? reader : { ...reader, text: async () => draftText };
  }
  if (source.skillDir) {
    const url = skillFileUrl(source);
    return urlReader(url, { stamp: await stampOf(url) });
  }
  const url = `/api/files/raw?id=${encodeURIComponent(source.attachmentId)}`,
    head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (head?.ok)
    // 落了盘的附件另有上传时抽下的正文：预览时重抽不成（PDF 的库没载入、文件太大）就退回那一份，
    // 不至于明明抽过却写着「未能抽出正文」
    return urlReader(url, {
      stamp: stampFromHead(head),
      extracted: async () => (await getAttachmentMeta(source.attachmentId).catch(() => null))?.extractedText || ""
    });
  const file = await getAttachment(source.attachmentId);
  if (!file) throw Error(t("附件原件已找不到"));
  const blob = attachmentBlob(file);
  return {
    url: () => viewerBlobUrl(blob),
    text: async (limit = 0) => {
      const text = file.kind === "text" ? String(file.data) : await blob.text();
      return limit && text.length > limit ? text.slice(0, limit + 1) : text;
    },
    blob: async () => blob,
    extracted: String(file.extractedText || "")
  };
}
/** 预览落在哪儿：整页（卷宗、正文链接、附件、技能、听音）还是游目那一栏里（工作区点件）。
 * 落进游目时把 #fileViewer 挂进工作区内容区（#workContent）、加 .in-stage：位置由那一层定（见 styles/56-stage/60-work.css），
 * 只铺工作区的内容，栏顶的网页签与文件夹入口照旧在；仍是同一套预览、同一个关闭与层序；关掉再挂回 body。 */
let viewerHost = "page";
/** @param {"page"|"stage"} host */
function placeViewer(host) {
  const viewer = $("#fileViewer"),
    parent = host === "stage" ? $("#workContent") : document.body;
  viewerHost = host;
  if (!viewer || !parent) return;
  if (viewer.parentElement !== parent) parent.appendChild(viewer);
  viewer.classList.toggle("in-stage", host === "stage");
  viewer.setAttribute?.("role", host === "stage" ? "region" : "dialog");
  viewer.setAttribute?.("aria-modal", String(host !== "stage"));
}
// 终端与正文按同一份原文算行号。预览节点与编辑框里的换行都已归一为 LF，偏移直接供 Range / setSelectionRange 使用。
/** @returns {[number, number] | null} */
function viewerLineOffsets(text, first, last = first) {
  if (!text) return null;
  let start = 0;
  for (let i = 1; i < first; i++) {
    start = text.indexOf("\n", start) + 1;
    if (!start) return null;
  }
  let end = text.indexOf("\n", start);
  for (let i = first; i < last && end >= 0; i++) end = text.indexOf("\n", end + 1);
  return [start, end < 0 ? text.length : end];
}
function viewerLineRange(stage, first, last = first) {
  const node = stage.querySelector(".file-viewer-code")?.firstChild;
  if (node?.nodeType !== Node.TEXT_NODE) return null;
  const offsets = viewerLineOffsets(node.textContent, first, last);
  if (!offsets) return null;
  const range = document.createRange();
  range.setStart(node, offsets[0]);
  range.setEnd(node, offsets[1]);
  stage.scrollTop += range.getBoundingClientRect().top - stage.getBoundingClientRect().top - stage.clientHeight / 3;
  return range;
}
// 只染字，不动人的选区，也不唤出引用浮签。不支持淡染时仍能定位。
function markViewerLines(stage, lines) {
  const range = viewerLineRange(stage, lines.first, lines.last),
    highlights = globalThis.CSS?.highlights;
  if (!range || !highlights || typeof Highlight === "undefined") return;
  const mark = new Highlight(range);
  highlights.set("yan-file-lines", mark);
  setTimeout(() => {
    if (highlights.get("yan-file-lines") === mark) highlights.delete("yan-file-lines");
  }, 2400);
}
/** @param {{file?:string, attachmentId?:string, skillDir?:string, skillPath?:string, lines?:{first:number, last:number}}} source 本机的一件 { file }，或 { attachmentId }，或技能里的一件
 * @param {"page"|"stage"} [host] 落在整页还是游目那一栏里
 * @param {boolean} [raw] @param {string|null} [draftText] HTML 草稿的未保存正文：只换正文，图片与脚本仍相对原件 */
async function openFileViewer(source, name = "", trigger = null, host = "page", raw = false, draftText = null) {
  const revision = ++viewerRevision;
  const viewer = $("#fileViewer");
  if (!viewer) return;
  // 从预览里的引用跳过去的：焦点原本在那条链接上，替换后它就没了；落回预览台，Esc 才接着收得着（层序见 defineLayer）
  const fromViewer = !!trigger?.closest?.("#fileViewer");
  placeViewer(host);
  const title =
      name ||
      String(source.file || "")
        .split("/")
        .pop() ||
      t("附件"),
    viewKind = fileKind(title).view || "none",
    // 行号指原文而非排版后的段落或表格；网页指行也不启动网页预览。
    asCode = ((raw || source.lines) && (viewKind === "markdown" || viewKind === "html")) || (source.lines && viewKind === "table"),
    kind = asCode ? "code" : viewKind;
  viewerSource = source;
  viewerReturnFocus = focusReturn(trigger || document.activeElement);
  revokeViewerUrls();
  showNow(viewer);
  setViewerSeal();
  $("#fileViewerOpen").classList.remove("hidden");
  $("#fileViewerName").textContent = title;
  $("#fileViewerNote").innerHTML = "";
  const stage = $("#fileViewerStage");
  delete stage._workDiffHtml;
  stage.innerHTML = `<div class="file-viewer-empty">${t(`正在取出…`)}</div>`;
  if (host !== "stage") $("#fileViewerClose").focus();
  else if (fromViewer) stage.focus({ preventScroll: true });
  // 目录先回包时可等这一代预览收尾，再取真正装上的版本。
  let settle = /** @type {(() => void) | null} */ (null);
  if (host === "stage" && source.file && draftText == null) {
    const settled = new Promise(resolve => {
      settle = () => resolve(undefined);
    });
    viewerPendingLoad = { revision, settled };
  }
  try {
    let html,
      diskStamp = "";
    const liveHtml = kind === "html" && !!source.file;
    // 有磁盘路径的本机网页都走这一条：浏览器以原件所在目录为基址取相对资源（图、样式、脚本、字体），
    // 不先把 HTML 取出、解析或截断，也不给网页桥接权限。根取这段对话的落脚处（工作区 / 卷宗）或文件所在的那一层；
    // 聊天里内嵌的交互 HTML、附件里的网页没有磁盘路径，仍交给页内的隔离运行时（见 fileViewerBody）。
    if (liveHtml) {
      // 网页由 iframe 自己取；父页在创建之前记原件的版本，不把目录条目当成已经显示的版本。
      if (host === "stage" && draftText == null) {
        diskStamp = await stampOf(localFileUrl(source.file));
        if (revision !== viewerRevision) return;
      }
      const preview = htmlPreviewFile(source.file, host === "stage" ? work.root : "");
      const { id, url } = await bridge(
        "/api/work/html-preview",
        { workdir: preview.root, path: preview.file, draft: draftText },
        AbortSignal.timeout(8000)
      );
      if (revision !== viewerRevision) return closeWorkspaceHtmlPreview(id);
      viewerHtmlPreview = id;
      html = `<iframe class="file-viewer-frame" data-work-html-preview sandbox="${htmlPreviewSandbox(url)}" src="${escapeHtml(url)}" title="${escapeHtml(title)}"></iframe>`;
    } else {
      // 其余内容由父页取出、交给共用的隔离预览
      const reader = await viewerReader(source, draftText);
      if (revision !== viewerRevision) return;
      html = await fileViewerBody(reader, title, kind, revision);
      if ("viewedStamp" in reader) diskStamp = reader.viewedStamp;
    }
    if (revision !== viewerRevision) return;
    delete stage._workDiffHtml;
    stage.innerHTML = html;
    // 抽取说明挪到顶栏（Word、表格、文字都一样），纸上不再单占一行。文档那一份带 data-head：顶栏只取其中
    // 「内容过长」这类截断话，前面的「本机按…」与打开原件的链接不再复述（2026-11-26 用户定）；表格、文字的小注没有这个记号，整句留着。
    // 正文那一份只加「挪走」的记号、不删：独立文档页（游目里铺满整屏那份）没有顶栏，说明与打开原件的链接仍写在纸上
    const note = $("#fileViewerStage .file-viewer-note");
    if (note) {
      $("#fileViewerNote").textContent = note.hasAttribute("data-head") ? note.dataset.head : note.textContent;
      note.classList.add("moved");
    }
    renderEnhancements(stage);
    if (source.lines) markViewerLines(stage, source.lines);
    if (host === "stage" && source.file) {
      if (draftText == null && (diskStamp || liveHtml)) viewerDiskVersion = { revision, stamp: diskStamp, liveHtml };
      workSyncViewerText(source.file, stage);
    }
    return !stage.querySelector("[data-viewer-unavailable]");
  } catch (error) {
    if (revision !== viewerRevision) return;
    // 正文没取到时下一次刷新可重试；本机交互网页仍由它自己的刷新策略处理。
    if (host === "stage" && source.file && draftText == null && kind !== "html")
      viewerDiskVersion = { revision, stamp: "", liveHtml: false };
    delete stage._workDiffHtml;
    stage.innerHTML = `<div class="file-viewer-empty">${t`未能预览：${escapeHtml(errorDetail(error, 120))}`}<br><button type="button" class="outline-btn" data-viewer-download>${t(`下载查看`)}</button></div>`;
  } finally {
    if (viewerPendingLoad?.revision === revision) viewerPendingLoad = null;
    settle?.();
  }
}
// 认不得、或只抽得出结构的文件：交给 Windows 的默认程序打开原件（卷宗与落了盘的附件都走桥接），不逐类去补预览
const VIEWER_OPEN_BUTTON = `<button type="button" class="outline-btn" data-viewer-open>${t(`以本机程序打开`)}</button>`;
async function openViewerWithSystem() {
  const source = viewerSource;
  try {
    if (source?.file) await bridge("/api/archive/open", { file: source.file }, AbortSignal.timeout(8000));
    else if (source?.attachmentId) await storeBridge("/api/files/open", { id: source.attachmentId }, AbortSignal.timeout(8000));
    else if (source?.skillDir)
      await storeBridge("/api/skills/open-item", { dir: source.skillDir, path: source.skillPath }, AbortSignal.timeout(8000));
    else return;
    toast(t("已在本机程序中打开"));
  } catch (error) {
    toast(t`打开失败：${errorDetail(error, 80)}`);
  }
}
// 预览器头上的「下载」：看的是卷宗就走桥接，是附件就从浏览器里取
function downloadViewerFile() {
  if (viewerSource?.attachmentId) void downloadAttachment(viewerSource.attachmentId);
  else if (viewerSource?.skillDir) {
    downloadHref(skillFileUrl(viewerSource, true), String(viewerSource.skillPath).split("/").pop() || "");
  } else if (viewerSource?.file) downloadFile(viewerSource.file);
}
// ODP 与旧附件只有 Markdown：只认抽取器写的页眉，不把正文里的二级标题另算一页。
/** @param {string} text */
function slidePagesFromText(text) {
  const pages = splitPages(text, "slide").map(item => item.text);
  return pages.length ? pages : [text];
}
/** @param {string[]} source @param {number} [ratio] */
function boundSlidePages(source, ratio = 16 / 9) {
  const pages = [];
  let left = MAX_EXTRACTED_CHARS;
  for (const raw of source) {
    const page = trimExtractedText(raw.slice(0, Math.max(0, left)));
    if (page) pages.push(page);
    if (raw.length > left) return { text: "", pages, ratio, cut: true };
    left -= raw.length;
  }
  return { text: "", pages, ratio, cut: false };
}

async function fileViewerBody(reader, name, kind, revision = viewerRevision, prepared = null) {
  if (kind === "image") return `<img class="file-viewer-image" src="${escapeHtml(reader.url())}" alt="${escapeHtml(name)}">`;
  // PDF 交给浏览器自带的阅读器；卷宗的响应带 CSP: sandbox，脚本不会以本站身份运行
  if (kind === "pdf") return `<iframe class="file-viewer-frame" src="${escapeHtml(reader.url())}" title="${escapeHtml(name)}"></iframe>`;
  // 音频摊成听音整页（放音不在这层浮层里，关了也不断，见 src/25-listen.js）；视频交给浏览器自带的播放器，编码认不得（如某些 mkv）时换成下载提示，见 bindViewerEvents
  if (kind === "audio") return listenPageHtml(listenTrackFrom(viewerSource, name, reader));
  if (kind === "video")
    return `<div class="file-viewer-media"><video controls preload="metadata" src="${escapeHtml(reader.url())}" title="${escapeHtml(name)}"></video></div>`;
  // 扩展名认不出、其实是文字的（Dockerfile、Makefile、.env…）：取开头一段闻一下，是字就照文字看，不给「无法预览」。
  // 闻中了不在这儿画：落下去走下面那条通用的文字路——这里只读了 64 KB，几百 MB 的日志照它画就少了「仅显示前 20 万字」那句
  let emptyText = false;
  if (kind === "none") {
    const head = await reader.text(65536);
    // 成功读到空正文时不用重读；读失败会抛出，非空的二进制仍只给占位。
    emptyText = head === "";
    if (!emptyText && !looksLikeText(head))
      return `<div class="file-viewer-empty" data-viewer-unavailable>${t(`此类文件无法在此预览`)}<br>${VIEWER_OPEN_BUTTON}<button type="button" class="outline-btn" data-viewer-download>${t(`下载`)}</button></div>`;
  }
  // 没有磁盘路径的网页（附件里的 HTML）放进与页内 ```html 同一个隔离沙箱：不能读本站的存储，也不能联网。
  // 有磁盘路径的本机网页不进这里：它们由浏览器照原件加载（见 openFileViewer），相对资源由那一份临时地址取。
  if (kind === "html") {
    // 大型网页不整份读入，更不将截断的脚本交给交互运行时。
    const htmlLimit = 2000000;
    let source = await reader.text(htmlLimit);
    if (source.length > htmlLimit)
      return `<div class="file-viewer-text"><p class="file-viewer-note">${t("网页过大，仅显示前 20 万字源码")}</p><pre class="file-viewer-code">${escapeHtml(source.slice(0, VIEWER_TEXT_CHARS))}</pre></div>`;
    let theme = vizTheme();
    // 附件或技能中的导出作品仍须解出源码：隔离运行时会移除外壳的 iframe。
    // 本机文件已在 openFileViewer 走原生预览，不经过这一支。
    const template = document.createElement("template");
    template.innerHTML = source;
    const frameSource = template.content.querySelector('iframe[sandbox="allow-scripts"][srcdoc]')?.getAttribute("srcdoc");
    if (frameSource) {
      template.innerHTML = frameSource;
      const packed = template.content.getElementById("yan-preview-export");
      if (packed) {
        try {
          const data = JSON.parse(packed.textContent);
          if (typeof data?.html === "string") {
            source = data.html;
            theme = data.theme || theme;
          }
        } catch {
          // 普通 HTML 也可能碰巧带同名标记；无效的导出数据仍按普通网页处理。
        }
      }
    }
    const id = `app${uid().replace(/[^a-z0-9]/gi, "")}`;
    setTimeout(() => {
      if (revision !== viewerRevision) return;
      const frame = $(`#fileViewerStage iframe[data-viewer-app="${id}"][sandbox="allow-scripts"]`);
      if (!frame) return;
      let loaded = false;
      frame.addEventListener("load", () => {
        if (revision !== viewerRevision || !frame.isConnected) return;
        if (!loaded) {
          loaded = true;
          if (frame.getAttribute("sandbox") === "allow-scripts")
            frame.contentWindow?.postMessage({ type: "yan-preview-render", id, html: source, theme, scroll: true }, "*");
          return;
        }
        // 沙箱内脚本自导航时立即清空 iframe，防止绕过离线 CSP 或仿冒预览 UI
        frame.src = "about:blank";
        toast(t("预览已尝试跳转，已拦截"));
      });
      frame.src = `./preview.html#${id}`;
    }, 0);
    return `<iframe class="file-viewer-frame" data-viewer-app="${id}" sandbox="allow-scripts" title="${t(`隔离的网页预览`)}"></iframe>`;
  }
  if (kind === "table") {
    // 四百行就够看了：只取一段（一行也可能很长），不把整个大表取回来
    const text = await reader.text(2000000),
      // 字符先到顶也是截了（一行上万字的大表，行数远不到四百）：末条记录没写完，不算数
      cut = text.length > 2000000,
      split = fileExtension(name) === "tsv" ? "\t" : ",",
      rows = parseDelimited(cut ? text.slice(0, 2000000) : text, split, 401, cut),
      cells = rows.slice(0, 400),
      note = [cut ? t`内容过长，只解析了开头一段` : "", rows.length > 400 ? t`仅显示前 400 行` : ""].filter(Boolean).join("；");
    if (!cells.length) return `<div class="file-viewer-empty">${cut ? t(`预览范围内没有完整记录`) : t(`空文件`)}</div>`;
    return `<div class="file-viewer-text file-viewer-fit"><table class="file-viewer-table"><thead><tr>${cells[0].map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>${cells
      .slice(1)
      .map(row => `<tr>${row.map(c => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
      .join("")}</tbody></table>${note ? `<p class="file-viewer-note">${note}</p>` : ""}</div>`;
  }
  if (kind === "doc") {
    // 从原件现抽（按结构抽成 Markdown）；原件取不到、或这回没抽出来（PDF 的库没载入、文件太大），
    // 退回上传时抽下的那一份（附件有，卷宗里的没有）。文中的图照抽出的路再从原件里取（见 withZipImages）。
    // 原件照 Blob 读成字节直接用，不再经 data: URL 转一趟 base64（大文档编一遍解一遍，纯属白耗）。
    // 抽过的正文按原件的「修改时刻 + 大小」留几份：同一份再打开不必重抽，原件改过则照新抽
    let bytes = prepared?.bytes || null,
      archive = prepared?.archive || null;
    const sort = fileKind(name).name,
      stamp = String(reader.stamp || ""),
      // 名字不够：同名的两件（两层的 README.md）大小与时刻恰好一样也少见，但地址各有各的
      cacheKey = !prepared && stamp ? `${reader.url?.() || name}|${stamp}` : "",
      cached = cacheKey ? docTextCache.get(cacheKey) : null,
      readBytes = async () => new Uint8Array(await (await reader.blob()).arrayBuffer());
    let doc = prepared ? { text: prepared.text } : cached;
    if (!doc)
      try {
        bytes = await readBytes();
        if (sort === "slides") {
          if (fileExtension(name) === "pptx") {
            archive = openZipArchive(bytes);
            const { pages, ratio, canvases, titles, notes } = await extractPptxSlides(bytes, archive);
            doc = boundSlidePages(pages, ratio);
            // 画布与页一一对：截了字就只留截得住的那几页
            doc.canvases = canvases.slice(0, doc.pages.length);
            doc.titles = titles.slice(0, doc.pages.length);
            doc.notes = notes.slice(0, doc.pages.length);
          } else doc = boundSlidePages(slidePagesFromText(await extractZipDocumentText("odp", bytes)));
        } else doc = { text: trimExtractedText(await extractDocumentText(name, bytes)) };
        if ((doc.text || doc.pages?.length) && cacheKey) {
          docTextCache.set(cacheKey, doc);
          if (docTextCache.size > DOC_TEXT_CACHE_MAX) docTextCache.delete(docTextCache.keys().next().value);
        }
      } catch {}
    if (!doc?.text && !doc?.pages?.length) {
      const fallback = String((typeof reader.extracted === "function" ? await reader.extracted() : reader.extracted) || "");
      // 上传时的旧正文可能已带截断尾注；照原字符上限取，尾注另写到页外，不交给 Markdown 分页。
      doc = sort === "slides" ? boundSlidePages(slidePagesFromText(fallback)) : { text: trimExtractedText(fallback) };
    }
    if (!doc.text && !doc.pages?.length)
      return `<div class="file-viewer-empty">${t(`未能抽出正文`)}<br>${VIEWER_OPEN_BUTTON}<button type="button" class="outline-btn" data-viewer-download>${t(`下载`)}</button></div>`;
    // 画布页不再说「不含原排版」：字的位置与大小照原件摆，只是图形从简。
    // 顶栏只说哪一句另记在 data-head 上（见 openFileViewer 取用）；纸上那份连同说明与「以本机程序打开」留给独立文档页
    const cut = doc.cut ? t`内容过长，只解析了开头一段` : "",
      note = `<p class="file-viewer-note" data-head="${escapeHtml(cut)}">${doc.canvases?.some(Boolean) ? t(`本机按文字位置排出，图形从简 ·`) : t(`本机按结构抽出，不含原排版 ·`)} <button type="button" class="viewer-open-link" data-viewer-open>${t(`以本机程序打开`)}</button>${cut ? ` · ${cut}` : ""}</p>`;
    let html;
    if (doc.pages?.length)
      html = slideViewerHtml(
        doc.pages,
        doc.ratio,
        note,
        fileExtension(name) === "pptx" ? "pptx" : "odp",
        doc.canvases,
        doc.titles,
        doc.notes
      );
    else {
      // 工作簿抽取器按「## 」一张表一节，其余文档不分页。
      const sections = sort === "sheet" ? doc.text.split(/^(?=## )/m).filter(part => part.trim()) : [];
      html = sections.length
        ? `<div class="file-viewer-text file-viewer-wide">${note}<div class="viewer-tabs">${sections
            .map(
              (part, i) =>
                `<button type="button" class="${i ? "" : "active"}" data-viewer-tab="${i}">${escapeHtml(part.match(/^## (.*)/)?.[1] || t`工作表 ${i + 1}`)}</button>`
            )
            .join("")}</div>${sections
            .map(
              (part, i) =>
                `<div class="viewer-sheet markdown${i ? " hidden" : ""}" data-viewer-panel="${i}">${renderMarkdown(part.replace(/^## .*\n+/, ""))}</div>`
            )
            .join("")}</div>`
        : `<div class="file-viewer-text markdown">${note}${renderMarkdown(doc.text)}</div>`;
    }
    // 缓存住的正文若带图，仍要从原件里取图（data-path 由 withZipImages 换掉）。
    if (cached && html.includes("data-path")) bytes = await readBytes().catch(() => null);
    return withZipImages(html, bytes, archive);
  }
  // 只要开头这一段：几百 MB 的日志不整份取回来再切
  const text = emptyText ? "" : await reader.text(VIEWER_TEXT_CHARS),
    // 截了要说一声：不然读的人当预览的末尾就是文件的末尾（原文件不动，下载、以本机程序打开都在）
    cut = text.length > VIEWER_TEXT_CHARS ? `<p class="file-viewer-note">${t("仅显示前 20 万字")}</p>` : "";
  if (kind === "markdown") return `<div class="file-viewer-text markdown">${renderMarkdown(text.slice(0, VIEWER_TEXT_CHARS))}${cut}</div>`;
  // HTML 会吞掉 <pre> 后紧跟的第一个换行；原文以空行起头时补回，行号才不偏一行。
  const leading = /^[\r\n]/.test(text) ? "\n" : "";
  return `<div class="file-viewer-text"><pre class="file-viewer-code">${leading}${escapeHtml(text.slice(0, VIEWER_TEXT_CHARS))}</pre>${cut}</div>`;
}
// 像不像一段字：与抽取器「闻」的是同一处判据（见 30-extract 的 textLooksBinary）——没有 NUL，控制字符与坏字不过 2%。
// 压缩包、可执行文件开头一段就满是这些
/** @param {string} text */
function looksLikeText(text) {
  return !!text && !text.includes("\0") && !textLooksBinary(text);
}
// CSV / TSV：引号里的换行仍属于同一个字段，显示上限按记录计。
// open＝给进来的这一段是被截断的（字符先到顶），末条多半没写完，不算
function scanDelimited(text, split, limit = Infinity, open = false) {
  const rows = [],
    spans = [];
  let row = [],
    cell = "",
    quoted = false,
    started = false,
    rowStart = 0;
  const finish = end => {
    if (started || row.length) {
      rows.push([...row, cell]);
      spans.push([rowStart, end]);
    }
    row = [];
    cell = "";
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      finish(i);
      if (rows.length >= limit) return { rows, spans, trailingNewline: true };
      if (ch === "\r" && text[i + 1] === "\n") i++;
      rowStart = i + 1;
    } else if (ch === '"') {
      quoted = true;
      started = true;
    } else if (ch === split) {
      row.push(cell);
      cell = "";
      started = true;
    } else {
      cell += ch;
      started = true;
    }
  }
  if (!open) finish(text.length);
  return { rows, spans, trailingNewline: /\r?\n$/.test(text) };
}
function parseDelimited(text, split, limit = Infinity, open = false) {
  return scanDelimited(text, split, limit, open).rows;
}
function serializeDelimitedCell(value, split) {
  const text = String(value ?? "");
  return text.includes(split) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function serializeDelimitedRow(row, split) {
  if (row.length === 1 && String(row[0] ?? "") === "") return '""';
  return row.map(cell => serializeDelimitedCell(cell, split)).join(split);
}
// 把改过的记录拼回原文：记录之间与末尾的原文（物理空行、记录内的换行、原来的换行风格）照原样留着，只换有改动的那几条。
// entries 按输出顺序给 { index, text }：index 是这条在原记录里的序号，新添的行用 -1。
// 接缝只认「原记录序号相邻」的那一对：两条之间隔着被删掉的记录时，隔着的原文里就夹着那些记录，不能整段抄回来。
function rebuildDelimited(text, spans, entries, trailingNewline = false) {
  let out = "",
    lastEmitted = -2, // 上一条写出去的原记录序号；-1 是上一条为新添的行，-2 是还没写过
    lastOriginal = -1, // 最后一条写出去的原记录，末尾换行从它之后取
    kept = false;
  for (const entry of entries) {
    if (entry.index >= 0 && spans[entry.index]) {
      let glue;
      if (lastEmitted === -2) glue = entry.index === 0 ? text.slice(0, spans[0][0]) : "";
      else if (lastEmitted === entry.index - 1) glue = text.slice(spans[lastEmitted][1], spans[entry.index][0]);
      else glue = "\n";
      out += glue + entry.text;
      lastEmitted = entry.index;
      lastOriginal = entry.index;
      kept = true;
    } else {
      out += (out ? "\n" : "") + entry.text;
      lastEmitted = -1;
    }
  }
  // 末尾只接最后一个原记录之后的换行：再往后是被删掉的那些记录，不能整段带回来（用指针免得切出数 MB 剩余文本）
  if (kept) {
    const start = spans[lastOriginal][1];
    let end = start;
    while (end < text.length && (text.charCodeAt(end) === 13 || text.charCodeAt(end) === 10)) end++;
    if (end > start) out += text.slice(start, end);
  } else if (trailingNewline) out += "\n";
  return out;
}
/** @param {boolean} [stop] 点的是 ×：摊着的若是正放的那一曲，一并停下；别的关法只收起，正放着的挂上顶栏接着放 */
function closeFileViewer(stop = false) {
  viewerRevision++;
  listenViewerClosed(stop);
  const target = viewerReturnFocus;
  viewerSource = null;
  viewerReturnFocus = null;
  revokeViewerUrls();
  // 纸沉下去、底淡掉（见 90-motion-responsive.css 的「开层」），淡完再清台面；其间又开了别的（revision 变了）就不清
  const revision = viewerRevision;
  hideWithFade($("#fileViewer"));
  setTimeout(() => {
    if (revision === viewerRevision) {
      const stage = $("#fileViewerStage");
      delete stage._workDiffHtml;
      stage.innerHTML = "";
      // 淡完才挪：正在淡出的那一份若立刻挂回 body，会从游目跳到整页去
      if (viewerHost === "stage") placeViewer("page");
    }
    // 预览里全屏着的作品随预览一起没了：页上的 work-mode 也得撤，不然对话区滚不动
    if (!document.querySelector(".work-expanded")) closeExpandedWork();
  }, 180);
  returnFocus(target);
}
// 不是一件文件、而是现成的一段内容（如一件文件在这一答里的改动）也摊在这层浮层里看：没有可下载的，下载键收起
/** 顶栏那一枚印：预览一律「览」，图的卡片换它自己的石青「图」（全页仍只一枚印） @param {string} [glyph] */
function setViewerSeal(glyph = t("览")) {
  const seal = $("#fileViewer .file-viewer-head > .seal");
  if (seal) seal.textContent = seal.dataset.seal = glyph;
}
/** @param {string} title @param {string} html @param {Element|null} [trigger] @param {string} [seal] 顶栏的印 @param {"page"|"stage"} [host] 落在整页还是游目那一栏里 */
function showInFileViewer(title, html, trigger = null, seal = t("览"), host = "page") {
  viewerRevision++;
  viewerSource = null;
  viewerReturnFocus = focusReturn(trigger || document.activeElement);
  revokeViewerUrls();
  placeViewer(host);
  showNow($("#fileViewer"));
  setViewerSeal(seal);
  $("#fileViewerOpen").classList.add("hidden");
  $("#fileViewerName").textContent = title;
  $("#fileViewerNote").innerHTML = "";
  const stage = $("#fileViewerStage");
  delete stage._workDiffHtml;
  stage.innerHTML = html;
  if (host !== "stage") $("#fileViewerClose").focus();
}
let imageViewerRevision = 0;
// 卷宗里的图；paths 是同看的一组（卷宗此刻列着的图），看图框底下排成一条小样、左右翻
function openArchiveImage(path, trigger = null, paths = [path]) {
  openImageSet(
    paths.map(item => ({ file: archiveFile(item) })),
    Math.max(0, paths.indexOf(path)),
    trigger
  );
}
// 看图框一回看的一组：每件是附件 { id }、本机的图 { file }，或点了取来的外链图 { src, name, url }；只一件时不出小样
let imageViewerSet = [],
  imageViewerIndex = 0;
/** @param {{ id?: string, file?: string, src?: string, name?: string, url?: string }[]} items @param {number} index @param {Element|null} trigger */
function openImageSet(items, index, trigger = null) {
  imageViewerSet = items;
  imageViewerReturnFocus = focusReturn(trigger || document.activeElement);
  const strip = $("#imageViewerStrip"),
    many = items.length > 1;
  $("#imageViewer").classList.toggle("has-strip", many);
  strip.classList.toggle("hidden", !many);
  strip.innerHTML = many
    ? items
        .map(
          (item, i) =>
            `<button type="button" data-strip-index="${i}"${item.file ? ` title="${escapeHtml(item.file.split("/").pop())}"` : ""}>${
              item.id
                ? `<img data-thumb="${escapeHtml(item.id)}" alt="">`
                : item.src
                  ? `<img src="${escapeHtml(item.src)}" alt="">`
                  : `<img src="${escapeHtml(localFileUrl(item.file))}" loading="lazy" decoding="async" alt="">`
            }</button>`
        )
        .join("")
    : "";
  if (many) void loadThumbnails(strip);
  // 底下那排小样取不回来时收掉，不挂破图；大图那一枚是复用的（closeImageViewer 还要 removeAttribute），不在这里换
  mendImages(strip);
  return showImageAt(index, true);
}
// 摊开组里的第几件，先按窗口大小看；附件先取元数据，落了盘的照同源地址画，取到时已换了别件就作罢
async function showImageAt(index, opening = false) {
  const item = imageViewerSet[index];
  if (!item) return;
  const revision = ++imageViewerRevision;
  let src, name, label;
  if (item.id) {
    let file;
    try {
      file = await getAttachmentMeta(item.id);
    } catch {
      if (revision === imageViewerRevision) toast(t("图片读取失败"));
      return;
    }
    if (revision !== imageViewerRevision) return;
    if (!file) {
      // 原件没了：大图那一枚是复用的，不能把上一幅留在画面里（名字也照实写）
      $("#imageViewerImage")?.removeAttribute("src");
      const empty = $("#imageViewerName");
      if (empty) empty.textContent = t("图片原件已找不到");
      return toast(t("图片原件已找不到"));
    }
    if (file.kind !== "image") return openFileViewer({ attachmentId: item.id }, file.name, imageViewerReturnFocus?.el);
    // 落了盘的照同源地址画：整张图不必先编成 data: URL 攥在页面里
    const url = await attachmentSrc(item.id);
    if (revision !== imageViewerRevision) return;
    if (!url) {
      $("#imageViewerImage")?.removeAttribute("src");
      const empty = $("#imageViewerName");
      if (empty) empty.textContent = t("图片原件已找不到");
      return toast(t("图片原件已找不到"));
    }
    [src, name, label] = [url, file.name, `${file.name || t("图片")} · ${formatFileSize(file.size)}`];
  } else if (item.src) {
    [src, name, label] = [item.src, item.name || "", `${item.name || t("图片")} · ${stageHost(item.url || "")}`];
  } else {
    // 卷宗之外的没有件数大小可报
    const rel = archiveRel(item.file),
      entry = rel === null ? null : (archiveEntries || []).find(file => file.path === rel);
    src = localFileUrl(item.file);
    name = entry?.name || "";
    label = entry ? `${entry.name} · ${formatFileSize(entry.size || 0)}` : item.file.split("/").pop();
  }
  imageViewerIndex = index;
  $("#imageViewerName").textContent = label;
  const image = $("#imageViewerImage");
  // 取不回来就摘掉 src：这一枚是复用的，不能换成别的节点（否则后再看别的图就指不到它了）
  image.onerror = () => image.removeAttribute("src");
  image.src = src;
  image.alt = name || t("图片预览");
  setImageViewerZoom(false);
  const marks = $("#imageViewerStrip").children;
  for (const mark of marks) mark.classList.toggle("on", mark === marks[index]);
  if (opening) {
    showNow($("#imageViewer"));
    $("#imageViewerClose").focus();
  }
  marks[index]?.scrollIntoView({ block: "nearest", inline: "center" });
}

// 文件查看器与图片查看器
function bindViewerEvents() {
  $("#fileViewerClose").onclick = () => {
    if (viewerHost === "stage" && work.active >= 0) workClosePreview();
    else closeFileViewer(true);
  };
  // 顶栏那枚小画的名字随语言走（index.html 里写的是中文原文）
  const openButton = $("#fileViewerOpen");
  openButton.setAttribute("title", t("本机打开"));
  openButton.setAttribute("aria-label", t("本机打开"));
  openButton.onclick = () => void openViewerWithSystem();
  const fileViewer = $("#fileViewer");
  bindDocPreviewPaging(fileViewer, () => !!viewerSource && !isShown("#imageViewer"));
  fileViewer.addEventListener("click", e => {
    if (e.target.closest("[data-viewer-download]")) return downloadViewerFile();
    if (e.target.closest("[data-viewer-open]")) return void openViewerWithSystem();
    if (viewerHost !== "stage" && (e.target === fileViewer || e.target === $("#fileViewerStage"))) closeFileViewer();
  });
  // 媒体的 error 不冒泡，在捕获阶段接：浏览器放不了这种编码，就别留一个转不动的播放器。
  // 桥接能用 ffmpeg 时会尝试给不兼容的封装换壳（见 server/video.js）；仍播不了可能是编码不兼容，或工具不可用、转封装未成。
  $("#fileViewerStage").addEventListener(
    "error",
    e => {
      if (!e.target.matches?.("audio, video")) return;
      const media = e.target.closest(".file-viewer-media");
      if (!media) return;
      media.outerHTML = `<div class="file-viewer-empty">${t(`此视频浏览器放不了，可交本机程序打开`)}<br>${VIEWER_OPEN_BUTTON}<button type="button" class="outline-btn" data-viewer-download>${t(`下载`)}</button></div>`;
    },
    true
  );
  $("#imageViewerClose").onclick = closeImageViewer;
  // 顶栏只留关闭：原图与适应窗口由点图本身换；图也能聚焦（index.html 里的 tabindex），Enter、空格同效。
  // 下载不在这设：附件条、卷宗条尾本就有下载的入口。
  const image = $("#imageViewerImage");
  image.setAttribute("title", t("切换原图"));
  image.addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggleImageViewerZoom();
  });
  $("#imageViewerStage").addEventListener("click", e => {
    if (e.target === image) toggleImageViewerZoom();
    else if (e.target === $("#imageViewerStage")) closeImageViewer();
  });
  // 一组里：点小样换那幅，← → 翻上一幅、下一幅，到头不绕回
  $("#imageViewerStrip").addEventListener("click", e => {
    const mark = /** @type {HTMLElement|null} */ (e.target.closest("[data-strip-index]"));
    if (mark) void showImageAt(Number(mark.dataset.stripIndex));
  });
  document.addEventListener("keydown", e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey || imageViewerSet.length < 2 || !isShown("#imageViewer")) return;
    e.preventDefault();
    const next = imageViewerIndex + step;
    if (next >= 0 && next < imageViewerSet.length) void showImageAt(next);
  });
}
function toggleImageViewerZoom() {
  setImageViewerZoom(!$("#imageViewerStage").classList.contains("actual"));
}
// 原图大小还是适应窗口；点图本身换，顶栏不另设按钮
function setImageViewerZoom(actual) {
  $("#imageViewerStage").classList.toggle("actual", actual);
}
let imageViewerReturnFocus = null;
function closeImageViewer() {
  const revision = ++imageViewerRevision;
  const viewer = $("#imageViewer");
  if (!isShown("#imageViewer")) return;
  hideWithFade(viewer);
  // 图随纸沉下去，淡完再撤
  setTimeout(() => {
    if (revision !== imageViewerRevision) return;
    $("#imageViewerImage").removeAttribute("src");
    $("#imageViewerStrip").innerHTML = "";
    setImageViewerZoom(false);
  }, 180);
  imageViewerSet = [];
  const target = imageViewerReturnFocus;
  imageViewerReturnFocus = null;
  returnFocus(target);
}
// 图片查看器盖在卷宗预览之上，先收它（连同底下的预览）；CSV、Markdown、PDF 这些预览单独开着时，Esc 也得关得掉
defineLayer({
  name: "image",
  rank: 130,
  open: () => isShown("#imageViewer"),
  close: () => {
    closeImageViewer();
    closeFileViewer();
  }
});
defineLayer({
  name: "file",
  rank: 120,
  open: () => isShown("#fileViewer") && (viewerHost !== "stage" || !!$("#fileViewer").contains(document.activeElement)),
  close: () => {
    if (viewerHost === "stage" && work.active >= 0) workClosePreview();
    else closeFileViewer();
  }
});
