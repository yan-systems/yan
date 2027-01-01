import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./harness.mjs";

// 走真实的切签与编辑器；只替换排版、目录重画和取件。
function fixture(t) {
  const f = load([
    "work",
    "workDrafts",
    "workActivate",
    "workToggleEditor",
    "document",
    `setup: (stage, frame, read) => {
      workPaint = workSyncTextareaHeight = () => {};
      workShowEditorFrame = frame;
      workViewingTarget = () => ({ same: true });
      bridge = read;
      workMoveCellCaret = cell => cell.focus();
      latestChangeReply = () => ({ id: 'reply' });
      workDiffHtml = () => 'diff';
      showInFileViewer = () => { viewerHost = 'stage'; stage.scrollTop = stage.scrollLeft = 0; stage.input = null; };
      document.querySelector = selector => selector === '#fileViewerStage' ? stage : selector === '#fileViewerStage .work-file-editor' ? stage.input : null;
    }`
  ]);
  const { document } = f,
    { querySelector, activeElement } = document;
  t.after(() => Object.assign(document, { querySelector, activeElement }));
  const read = Promise.withResolvers(),
    stage = {
      querySelector(selector) {
        if (selector === ".work-table-editor") return this.table;
        if (selector === ".work-file-editor") return this.input;
        if (selector === ".file-viewer-text") return this;
        return null;
      },
      addEventListener() {}
    };
  const frame = (_, html) => {
    stage.scrollTop = stage.scrollLeft = 0;
    stage.input = stage.table = null;
    if (html.includes("work-table-editor")) {
      const listeners = {};
      const cell = {
        dataset: { row: "1", col: "1" },
        closest: () => cell,
        focus() {
          document.activeElement = cell;
          listeners.focusin({ target: cell });
        }
      };
      stage.table = {
        dataset: {},
        addEventListener(type, listener) {
          listeners[type] = listener;
        },
        querySelector: selector => (selector === '.work-table-cell[data-row="1"][data-col="1"]' ? cell : null),
        cell
      };
      return stage;
    }
    stage.input = {
      addEventListener() {},
      focus() {
        document.activeElement = this;
      },
      setSelectionRange(start, end, direction) {
        Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
      }
    };
    return stage;
  };
  const tabs = ["a.txt", "b.txt"].map(path => ({ path }));
  Object.assign(f.work, { open: true, root: "/root", tabs, active: -1 });
  for (const tab of tabs) f.workDrafts.set(tab.path, { text: "123456789" });
  f.setup(stage, frame, () => read.promise);
  return { ...f, stage, read };
}

test("自动接回页签只还原位置；主动切回才把焦点交还原选区", t => {
  const { workActivate, document, stage } = fixture(t),
    elsewhere = {};
  workActivate(0);
  stage.input.setSelectionRange(2, 6, "backward");
  stage.scrollTop = 45;
  stage.scrollLeft = 7;
  workActivate(1);
  document.activeElement = elsewhere;
  workActivate(0);
  assert.equal(document.activeElement, elsewhere);
  assert.equal(stage.scrollTop, 45);
  assert.equal(stage.scrollLeft, 7);
  workActivate(1);
  workActivate(0, {});
  assert.equal(document.activeElement, stage.input);
  assert.deepEqual([stage.input.selectionStart, stage.input.selectionEnd, stage.input.selectionDirection], [2, 6, "backward"]);
});

test("取编辑稿期间人已去别处输入，回包只装稿，不抢焦点", async t => {
  const { work, workDrafts, workToggleEditor, document, stage, read } = fixture(t);
  work.active = 0;
  workDrafts.clear();
  document.activeElement = document.body;
  const opening = workToggleEditor();
  const elsewhere = (document.activeElement = {});
  read.resolve({ text: "取回的稿", sig: "sig" });
  await opening;
  assert.equal(stage.input.value, "取回的稿");
  assert.equal(document.activeElement, elsewhere);
});

test("TSV 的格子与源码各留自己的位置，后台重画不抢焦点也不忘格子", t => {
  const { work, workDrafts, workActivate, document, stage } = fixture(t);
  const tab = work.tabs[0];
  tab.path = "table.tsv";
  workDrafts.set(tab.path, { text: "甲\t乙\n丙\t丁" });
  workActivate(0);
  stage.table.cell.focus();
  stage.scrollTop = 99;
  const elsewhere = (document.activeElement = {});
  tab.raw = true;
  workActivate(0, {});
  stage.scrollTop = 13;
  stage.input.setSelectionRange(1, 1, "forward");
  document.activeElement = elsewhere;
  tab.raw = false;
  workActivate(0);
  assert.equal(document.activeElement, elsewhere);
  assert.equal(stage.scrollTop, 99);
  workActivate(1);
  workActivate(0, {});
  assert.equal(document.activeElement, stage.table.cell);
  tab.raw = true;
  workActivate(0, {});
  assert.equal(stage.scrollTop, 13);
  assert.equal(stage.input.selectionStart, 1);
});

test("同路径文件与改动对照分记滚距，换掉的临时对照不把位置留给新签", t => {
  const { work, workActivate, stage } = fixture(t);
  work.tabs[1] = { path: "a.txt", diff: true };
  workActivate(0);
  stage.scrollTop = 19;
  workActivate(1);
  stage.scrollTop = 101;
  workActivate(0);
  assert.equal(stage.scrollTop, 19);
  workActivate(1);
  assert.equal(stage.scrollTop, 101);
  work.tabs[1] = { path: "b.txt", diff: true };
  workActivate(1);
  assert.equal(stage.scrollTop, 0);
});
