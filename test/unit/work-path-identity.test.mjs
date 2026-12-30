import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = file => readFileSync(new URL(`../../src/${file}`, import.meta.url), "utf8");
const workDir = new URL("../../src/26-stage/60-work/", import.meta.url);
const workspace =
  source("13-files/15-refs.js") +
  "\n" +
  readdirSync(workDir)
    .filter(name => name.endsWith(".js"))
    .sort()
    .map(name => readFileSync(new URL(name, workDir), "utf8"))
    .join("\n");
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

// 执行工作区的入口和借看按键监听；只有 DOM、预览取件和桥接在边界替换。不访问真实 UNC 共享。
function setup(root) {
  const listeners = new Map(),
    reads = [],
    moves = [],
    input = { value: "", focus() {}, setSelectionRange() {} };
  let pendingPreview;
  const context = vm.createContext({
    AbortSignal,
    t: value => value,
    CSS: { escape: String },
    $: selector =>
      ({
        "#stageWork": { addEventListener: (type, callback) => listeners.set(type, callback) },
        "#stageWorkBtn": { addEventListener() {} },
        "#fileViewer": { classList: { contains: () => true } },
        "#workStrips .work-rename": input
      })[selector],
    document: { querySelector: () => null },
    window: { addEventListener() {} },
    currentConversation: () => null,
    latestChangeReply: () => null,
    fileKind: () => ({ group: "text" }),
    fileExtension: file => file.split(".").pop().toLowerCase(),
    parentDir: file => file.slice(0, file.lastIndexOf("/")),
    viewerHost: "stage",
    viewerSource: null,
    viewerRevision: 0,
    viewerDiskVersion: null,
    viewerPendingLoad: null,
    isShown: () => !!context.viewerSource,
    closeFileViewer: () => (context.viewerSource = null),
    openFileViewer: ref => {
      context.viewerSource = ref;
      const pending = pendingPreview;
      pendingPreview = null;
      return pending || Promise.resolve();
    },
    toast: message => assert.fail(message),
    bridge: (api, body) => {
      if (api === "/api/work/read") {
        reads.push(body);
        return Promise.resolve({ sig: "read", text: "原文" });
      }
      if (api === "/api/archive/move") {
        const { promise, resolve, reject } = Promise.withResolvers();
        moves.push({ body, resolve, reject });
        return promise;
      }
      assert.equal(api, "/api/archive/list");
      return Promise.resolve({ entries: [], dirs: [] });
    }
  });
  vm.runInContext(workspace, context);
  Object.assign(context, {
    workPaint() {},
    workPaintTabs() {},
    workRenderEditor() {}
  });
  const { work, workDrafts } = vm.runInContext("({ work, workDrafts })", context);
  work.open = true;
  context.workSetRoot(root);
  context.bindWork();
  return {
    context,
    work,
    workDrafts,
    reads,
    moves,
    active: () => work.tabs[work.active],
    open: file => context.workOpenPath(file, null, true, false),
    showBorrowed: file => (context.viewerSource = { file }),
    clickBorrowed: () => {
      const target = { closest: selector => (selector === "[data-work-edit-borrowed]" ? target : null) };
      listeners.get("click")({ target });
    },
    holdPreview: () => {
      const { promise, resolve } = Promise.withResolvers();
      pendingPreview = promise;
      return resolve;
    },
    rename: (path, name) => {
      context.workStartRename(path);
      input.value = name;
      return context.workCommitInline();
    }
  };
}

test("只有新建文件接受逐层相对路径，写成后才展开父夹并固定新签", async () => {
  const root = "C:/Work",
    { context, work, active, rename } = setup(root),
    input = context.$("#workStrips .work-rename"),
    calls = [],
    notices = [];
  context.toast = message => notices.push(message);
  context.bridge = async (api, body) => {
    calls.push({ api, ...body });
    if (api === "/api/work/write") {
      assert.equal(work.expanded.size, 0);
      return { path: "Docs/设计/说明.md" };
    }
    return {};
  };
  await rename(`${root}/a`, "docs/b");
  context.workStartCreate(root, "dir");
  input.value = "docs/设计";
  await context.workCommitInline();
  context.workStartCreate(root, "file");
  const invalid = ["/a", "C:/a", "C:a", "\\\\host\\a", "a//b", "a/", "a/../b", "a/./b", "a/ /b", "a/\0b"];
  for (const name of invalid) {
    input.value = name;
    await context.workCommitInline();
  }
  assert.equal(notices.length, invalid.length + 2);
  assert.equal(calls.length, 0);
  input.value = "docs\\设计/说明.md";
  await context.workCommitInline();
  assert.deepEqual(calls[0], {
    api: "/api/work/write",
    workdir: root,
    path: "docs/设计/说明.md",
    content: "",
    create: true,
    workspace: true
  });
  assert.deepEqual(
    calls
      .slice(1)
      .map(call => call.root)
      .sort(),
    [root, `${root}/Docs`, `${root}/Docs/设计`]
  );
  assert.equal(active().path, `${root}/Docs/设计/说明.md`);
  assert.equal(active().pinned, true);
});

for (const [label, root, alias, same] of [
  ["Windows 盘符", "C:/Work", String.raw`c:\work\.\NOTE.txt`, true],
  ["Windows UNC", "//Host/Share/Work", String.raw`\\host\share\work\NOTE.txt`, true],
  ["POSIX", "/tmp/Work", "/tmp/Work/NOTE.txt", false]
]) {
  const file = `${root}/Note.txt`;
  test(`${label}：借看判定和关闭预览认同一份文件`, async () => {
    const { open, active, showBorrowed, context } = setup(root);
    await open(file);
    showBorrowed(alias);
    assert.equal(Boolean(context.workViewingTarget().borrowed), !same);
    context.workClosePreview();
    assert.equal(active()?.path, same ? undefined : file);
  });

  test(`${label}：编辑入口只认原文件，读件仍用页签原路径`, async () => {
    const { open, reads, context } = setup(root);
    await open(file);
    await context.workToggleEditor(alias);
    assert.deepEqual(
      reads.map(read => read.path),
      same ? [file] : []
    );
  });

  test(`${label}：借看转编辑，盘符或共享别名复用页签，POSIX 同名异大小写另开`, async () => {
    const { open, active, work, reads, showBorrowed, clickBorrowed, holdPreview } = setup(root);
    await open(file);
    await open(`${root}/引用.md`);
    showBorrowed(alias);
    const release = holdPreview();
    clickBorrowed();
    release();
    await nextTurn();
    assert.equal(work.tabs.length, same ? 2 : 3);
    assert.equal(active().path, same ? file : alias);
    assert.deepEqual(
      reads.map(read => read.path),
      [same ? file : alias]
    );
  });
}

test("diff 页签里点开另一份也算借看：× 回 diff，不拿它的键冒充", async () => {
  const root = "C:/Work",
    file = `${root}/Note.txt`;
  const { open, work, showBorrowed, context } = setup(root);
  await open(`${root}/引用.md`);
  work.tabs.push({ path: `${root}/改动.md`, diff: true, raw: false, pinned: false });
  work.active = work.tabs.length - 1;
  showBorrowed(file);
  const target = context.workViewingTarget();
  assert.equal(target.borrowed, file);
  assert.equal(target.same, false);
  const count = work.tabs.length;
  context.workClosePreview();
  assert.equal(work.tabs.length, count);
  assert.equal(work.tabs[work.active].diff, true);
});

test("借看打开的回包跨过换根再回来，即使打开了同一文件也不进编辑", async () => {
  const root = "C:/Work",
    file = `${root}/Note.txt`;
  const { open, reads, showBorrowed, clickBorrowed, holdPreview, context } = setup(root);
  await open(`${root}/引用.md`);
  showBorrowed(file);
  const release = holdPreview();
  clickBorrowed();
  context.workEnterDir("C:/Other");
  context.workEnterDir(root);
  await open(file);
  release();
  await nextTurn();
  assert.equal(reads.length, 0);
});

test("Windows 大小写-only 改名重键别名页签与草稿，同根换写法不换生命周期", async () => {
  const root = "C:/Work",
    canonical = `${root}/Note.txt`,
    alias = "c:/WORK/NOTE.TXT",
    next = `${root}/note.txt`;
  const { open, active, work, workDrafts, context, moves, rename } = setup(root);
  await open(alias);
  await context.workToggleEditor();
  const draft = workDrafts.get(alias);
  const pending = rename(canonical, "note.txt");
  context.workEnterDir("c:/WORK/./");
  assert.equal(work.root, root);
  assert.equal(moves[0].body.root, root);
  assert.equal(moves[0].body.path, canonical);
  assert.equal(moves[0].body.name, "note.txt");
  moves[0].resolve({ path: "note.txt" });
  await pending;
  assert.equal(active().path, next);
  assert.equal(workDrafts.has(alias), false);
  assert.equal(workDrafts.get(next), draft);
  assert.equal(draft.scope.path, next);
});

for (const [label, root, file, distinct] of [
  ["UNC", "//Host/Share/Work", "//host/SHARE/WORK/./OLD/Sub/Note.txt", "Old2"],
  ["POSIX", "/tmp/Work", "/tmp/Work/Old/Sub/Note.txt", "OLD"]
]) {
  test(`${label}：文件夹改名迁子文件的稿，不迁相邻目录`, async () => {
    const neighbor = `${root}/${distinct}/Other.txt`,
      next = `${root}/New/Sub/Note.txt`;
    const { open, active, work, workDrafts, context, moves, rename } = setup(root);
    await open(neighbor);
    await open(file);
    await context.workToggleEditor();
    const draft = workDrafts.get(file);
    context.document.querySelector = selector => (selector.endsWith("[data-work-dir]") ? {} : null);
    const pending = rename(`${root}/Old`, "New");
    moves[0].resolve({ path: "New" });
    await pending;
    assert.equal(active().path, next);
    assert.equal(work.tabs[0].path, neighbor);
    assert.equal(workDrafts.has(file), false);
    assert.equal(workDrafts.get(next), draft);
    assert.equal(draft.scope.path, next);
  });
}

test("改名旧回执跨过换根再回来，不重键新页签或清掉新改名", async () => {
  const root = "C:/Work",
    file = `${root}/Note.txt`;
  const { open, active, work, context, moves, rename } = setup(root);
  const first = rename(file, "OldReply.txt");
  context.workEnterDir("C:/Other");
  context.workEnterDir(root);
  await open(file);
  const second = rename(file, "NewReply.txt");
  moves[0].resolve({ path: "OldReply.txt" });
  await first;
  assert.equal(active().path, file);
  assert.equal(work.renaming, file);
  assert.equal(work.renameSaving, true);
  moves[1].resolve({ path: "NewReply.txt" });
  await second;
  assert.equal(active().path, `${root}/NewReply.txt`);
  assert.equal(work.renameSaving, false);
});

// Same path clicked/reloaded after the move began is a new read, even if the tab object was reused.
test("late rename does not retarget a renewed preview; the path edit is reserved until the receipt", async () => {
  const root = "C:/Work",
    file = `${root}/Note.txt`;
  const { open, active, context, reads, moves, rename } = setup(root);
  const notices = [];
  context.toast = message => notices.push(message);
  await open(file);
  const tab = active();
  const pending = rename(file, "Moved.txt");
  await context.workOpenPath(file, null, false, false); // same tab, new read generation
  assert.equal(active(), tab);
  await context.workToggleEditor();
  assert.equal(reads.length, 0);
  assert.equal(notices.length, 1);
  moves[0].resolve({ path: "Moved.txt" });
  await pending;
  assert.equal(active().path, file);
  await context.workToggleEditor();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].path, file);
});

test("a retained draft follows its actual rename across a root change and reserves destination edits", async () => {
  const root = "C:/Work",
    file = `${root}/Note.txt`,
    moved = `${root}/Moved.txt`;
  const { open, context, active, workDrafts, reads, moves, rename } = setup(root);
  const notices = [];
  context.toast = message => notices.push(message);
  await open(file);
  await context.workToggleEditor();
  const draft = workDrafts.get(file);
  draft.text = "unsaved";
  const pending = rename(file, "Moved.txt");
  context.workEnterDir("C:/Other");
  context.workEnterDir(root);
  await open(moved);
  await context.workToggleEditor();
  assert.equal(reads.length, 1, "new target editor cannot claim the retained draft's destination");
  assert.equal(notices.length, 1);
  moves[0].resolve({ path: "Moved.txt" });
  await pending;
  assert.equal(workDrafts.has(file), false);
  assert.equal(workDrafts.get(moved), draft);
  assert.equal(draft.scope.path, moved);
  assert.equal(draft.text, "unsaved");
  assert.equal(active().path, moved);
});

// Reservations are path-scoped and released on an error receipt as well as success.
test("an unrelated editor remains available and a failed move releases its path", async () => {
  const root = "C:/Work",
    file = `${root}/Note.txt`,
    other = `${root}/Other.txt`;
  const { open, context, reads, moves, rename } = setup(root);
  context.toast = () => {};
  context.errorDetail = String;
  await open(file);
  const pending = rename(file, "Moved.txt");
  await open(other);
  await context.workToggleEditor();
  assert.equal(reads[0].path, other);
  moves[0].reject(new Error("fixture failure"));
  await pending;
  await open(file);
  await context.workToggleEditor();
  assert.equal(reads[1].path, file, "failed receipt did not leave a stale lease");
});
