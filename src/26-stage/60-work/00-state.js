// 言 · 工作区 · 状态：面板状态、编辑稿与改名归属登记（从 60-work.js 拆出；独立目录树、页签与内容区，复用桥接、文件图及预览能力）
const work = {
  // true 时舞台显示工作区，false 时显示浏览器；并非两个同时展开的区域。
  open: false,
  /** @type {string} 绑的目录，也是此刻站着的那一层（绝对路径，正斜杠） */
  root: "",
  // 换根会重建工作区，即使稍后回到同一路径，那也不是发请求时的那一份。
  rootRev: 0,
  /** @type {{id:string, root:string}|null} 当前对话与它（或待绑）目录的「同一处」判据（见 workPathKey）；同一段里走层不重置，同一目录换对话也不重置 */
  context: null,
  /** @type {"list"|"changes"|"search"} */
  mode: "list",
  /** @type {Set<string>} */
  expanded: new Set(),
  /** @type {Map<string, any>} */
  branches: new Map(),
  /** @type {{path:string,diff:boolean,raw:boolean,pinned:boolean,diffPosition?:{top:number,left:number}}[]} */
  tabs: [],
  active: -1,
  collapsed: false,
  search: "",
  /** @type {WorkRow[]} */
  searchRows: [],
  searchStatus: "",
  /** @type {AbortController|null} */
  searchController: null,
  terminal: false,
  /** @type {{id:string, cwd:string, command:string, prompt:string, text:string, status:string}[]} */
  terminalRuns: [],
  terminalDir: "",
  terminalWide: false,
  /** @type {string[]} */
  terminalHistory: [],
  terminalHistoryAt: 0,
  terminalDraft: "",
  /** @type {{controller:AbortController, job:{id:string,key:string}|null, stopping:boolean}|null} */
  command: null,
  /** @type {{ path: string, name: string, size: number, modifiedAt: string }[]} 这一层的件，路径相对根 */
  entries: [],
  /** @type {{ path: string, name: string, files?: number, folders?: number, modifiedAt?: string }[]} 夹，同上 */
  dirs: [],
  /** 当前目录或改动路径已查完 */
  full: false,
  /** @type {Map<string, { kind: string, size?: number, modifiedAt?: string } | null>} */
  changeEntries: new Map(),
  /** @type {{ path: string, created: boolean }[]} 与 changeEntries 是同一趟取的快照 */
  changeFiles: [],
  /** @type {string|null} 改动面所属答复 */
  changeReply: null,
  truncated: false,
  error: "",
  /** @type {{ dir: string, kind: "file"|"dir" }|null} */
  creating: null,
  /** @type {string} */
  renaming: "",
  renameSaving: false,
  // 每一趟「新建 / 改名」各领一个号：回执回来只清自己那一趟的标记。
  // 不认号的话，先前那一趟迟到的回执会把后来这一趟刚立起的标记抹掉（见 workDropInlineTicket）
  inlineTicket: 0,
  searchDir: "",
  /** 画着的是哪一副样子（""/list/empty）：壳子只在换样子时重画 */
  rev: 0
};

// 编辑稿留在本页内存，切换页签、浏览器、对话不会抹去未保存的字。
/** @type {Map<string, {scope:{workdir:string,path:string,roam:boolean}, base:string, text:string, sig:string, saving:boolean, sent?:string, office?:{parts:Record<string,string>, extension:string, original:string, preview:Awaited<ReturnType<typeof officeInlinePreview>>, position?:ReturnType<typeof workCapturePosition>}}>} */
const workDrafts = new Map();
// 改名在回执到达之前保有源、目的路径及原稿对象的归属。未存的稿会跨根保留，故不把这份归属随视图清空。
const workMoves = new Set();
const workOpened = new WeakMap();
/** @type {Map<string, ReturnType<typeof workCapturePosition>>} */
const workPositions = new Map();
/** @type {Set<string>} */
const workTextFiles = new Set();
function workDirty(path) {
  const draft = workDrafts.get(path);
  // 保存中另有一份已交出去的快照：回执未到之前，即便输入又改回旧文（与 base 相同），盘上也可能已写成提交的那份，
  // 这一答还没结清，离页仍需拦（见 workSaveEditor）。
  return !!draft && (draft.base !== draft.text || (draft.saving && draft.sent !== undefined && draft.sent !== draft.text));
}
function workCanEdit(tab) {
  if (!tab || tab.diff) return false;
  return (
    fileKind(tab.path).group === "text" ||
    workTextFiles.has(tab.path) ||
    ["docx", "xlsx", "odt", "ods", "ipynb"].includes(fileExtension(tab.path))
  );
}
function workSyncViewerText(path, stage) {
  if (stage?.querySelector(".file-viewer-code")) workTextFiles.add(path);
  else workTextFiles.delete(path);
  workPaintTabs();
}
function workSyncTextareaHeight(input) {
  if (CSS.supports?.("field-sizing", "content")) return;
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
}
