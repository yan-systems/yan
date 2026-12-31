import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const { marked } = createRequire(import.meta.url)("../../vendor/marked.umd.js");

test("只认原路末尾完整的正行号，先拆片段再解文件名", () => {
  const { refLines, refTarget, localFileName } = load(["refLines", "refTarget", "localFileName"]);
  const anchor = { dir: "C:/work", scopes: [] };
  assert.deepEqual(refLines("a.js#L328"), { first: 328, last: 328 });
  assert.deepEqual(refLines("a%23L2.md#L328-L346"), { first: 328, last: 346 });
  for (const path of [
    "a%23L2.md",
    "a.js",
    "#L3",
    "a.js#intro#L2",
    "a.js#L0",
    "a.js#L3-L2",
    "a.js#L1-3",
    "a.js#L2x",
    "a.js#L9007199254740992"
  ])
    assert.equal(refLines(path), null, path);
  for (const path of ["a%23L2.md#L3", "file:///C:/work/a%23L2.md#L3"]) {
    assert.equal(localFileName(path), "a#L2.md");
    assert.deepEqual(refTarget(path, anchor), { file: "C:/work/a#L2.md" });
  }
  assert.equal(localFileName("https://example.org/src/a.js#L328"), "");
  for (const path of ["//host/share/a.js#L3", String.raw`\\host\share\a.js#L3`, "file://host/share/a.js#L3", "%5C%5Chost/share/a.js#L3"])
    assert.equal(refTarget(path, anchor), null, path);
});

test("终端单行和正文行段按同一份文本算偏移，首行越界不定位，末行越界截到文末", () => {
  const { viewerLineOffsets: offsets } = load(["viewerLineOffsets"]);
  const text = "\n甲🙂\n\n乙\n末";
  assert.deepEqual(offsets(text, 1), [0, 0]);
  assert.deepEqual(offsets(text, 2), [1, 4]);
  assert.deepEqual(offsets(text, 3), [5, 5]);
  assert.deepEqual(offsets(text, 2, 4), [1, 7]);
  assert.deepEqual(offsets(text, 4, 99999999), [6, text.length]);
  assert.equal(offsets(text, 6), null);
  assert.equal(offsets("", 1), null);
});

test("指位置不查成品，另有普通链接仍列一次；网址、共享路径不探查", async t => {
  const { replyDeliverables } = load(["replyDeliverables"]);
  const asked = [];
  t.after(() => delete globalThis.marked);
  globalThis.marked = marked;
  t.mock.method(globalThis, "fetch", async url => {
    asked.push(new URL(url, "http://localhost").searchParams.get("file"));
    return new Response(null, { headers: { "content-length": "10" } });
  });
  const files = await replyDeliverables(
    { workdir: "C:/work" },
    "[单](a.js#L328) [段](b.md#L328-L346) [网址](https://example.org/a.js#L1) [共享](file://host/share/a.js#L2) " +
      "[行](c.md#L1) [全文](c.md) [重复](c.md) [字面](x%23L2.md) [节](d.md#part) ![图](e.png)"
  );
  assert.deepEqual(asked, ["C:/work/c.md", "C:/work/x#L2.md", "C:/work/d.md", "C:/work/e.png"]);
  assert.deepEqual(
    files.map(f => f.name),
    ["c.md", "x#L2.md", "d.md", "e.png"]
  );
});

test("拒绝的共享地址不按行号去套本地同名文件", async t => {
  const f = load(["locateRef", `setup: () => { relocateRef = () => ({ file: 'C:/work/a.js' }); }`]);
  f.setup();
  const head = t.mock.method(globalThis, "fetch", async () => new Response());
  for (const path of ["file://host/share/a.js#L1", "//host/share/a.js#L1", "%5C%5Chost/share/a.js#L1"])
    assert.equal(await f.locateRef(path, "a.js", { dir: "C:/work", scopes: ["C:/work"] }), null);
  assert.equal(head.mock.callCount(), 0);
});

test("行号看源码；换件后旧正文才到，不滚动、不染到下一份", async t => {
  const pending = Promise.withResolvers(),
    started = Promise.withResolvers(),
    marks = [];
  const f = load([
    "openFileViewer",
    `setup: (started, pending, marks) => {
      const query = document.querySelector, stage = query('#fileViewerStage');
      document.querySelector = selector => {
        if (selector === '#fileViewerStage') return stage;
        if (selector.endsWith('.file-viewer-note')) return null;
        return Object.assign(query(selector), { focus() {} });
      };
      renderEnhancements = () => {};
      viewerReader = async source => ({ text: async () => {
        if (source.file === 'old.txt') { started.resolve(); return pending.promise; }
        return '<h1>新</h1>';
      } });
      markViewerLines = (stage, lines) => marks.push(lines);
      return {stage, restore: () => { document.querySelector = query; }};
    }`
  ]);
  const { stage, restore } = f.setup(started, pending, marks);
  t.after(restore);
  const old = f.openFileViewer({ file: "old.txt", lines: { first: 9, last: 10 } });
  await started.promise;
  const lines = { first: 1, last: 1 };
  for (const file of ["a.md", "a.csv", "a.html"]) {
    assert.equal(await f.openFileViewer({ file, lines }), true, file);
    assert.match(stage.innerHTML, /<pre class="file-viewer-code">&lt;h1&gt;新/);
  }
  pending.resolve("旧正文");
  await old;
  assert.match(stage.innerHTML, /新/);
  assert.deepEqual(marks, [lines, lines, lines]);
});
