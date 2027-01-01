import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("只给不同路径的同名签补目录，各取最短尾段；改动与原件共用路径", () => {
  const f = load(["work", "workTabDirs"]);
  const dirs = (...paths) => {
    f.work.tabs = paths.map(path => ({ path }));
    return f.workTabDirs();
  };
  assert.deepEqual(dirs("/a/src/x", "/b/src/x", "/b/lib/x", "/b/lib/X"), ["a/src", "b/src", "lib", ""]);
  assert.deepEqual(dirs("/x", "/a/x", "/b/a/x"), ["/", "/a", "b/a"]);
  assert.deepEqual(dirs("D:/A/src/X", "d:/b/Src/x", "d:/A/README"), ["A/src", "b/Src", ""]);
  f.work.tabs = [{ path: "C:/a/x", diff: true }, { path: "c:/A/X" }];
  assert.deepEqual(f.workTabDirs(), ["", ""]);
  f.work.tabs.push({ path: "C:/b/x" });
  assert.deepEqual(f.workTabDirs(), ["a", "A", "b"]);
});

function fixture(confirm, write) {
  const f = load([
    "work",
    "workDrafts",
    "workCloseTabs",
    `setup: (confirm, write) => {
    work.open = true;
    work.tabs = ["/a/x", "/b/x", "/c/x", "/d/x"].map(path => ({path, diff: false}));
    work.active = 1;
    askConfirm = confirm;
    bridge = write;
    workPaint = workPaintTabs = workRefresh = toast = () => {};
    workActivate = index => { work.active = index; };
  }`
  ]);
  f.setup(confirm, write);
  const tabs = [...f.work.tabs];
  const dirty = ({ path }) => {
    const draft = { scope: { path }, base: "旧", text: "新", sig: "原件", saving: false };
    f.workDrafts.set(path, draft);
    return draft;
  };
  return { ...f, tabs, dirty };
}

test("批量关签逐份征询，取消即停，未问到的签不动", async () => {
  const asked = [];
  const f = fixture(({ body }) => {
    asked.push(body);
    return asked.length === 1 ? "discard" : false;
  });
  const [a, b, c, d] = f.tabs;
  f.dirty(a);
  f.dirty(c);
  await f.workCloseTabs([a, c, d], b);
  assert.equal(asked.length, 2);
  assert.match(asked[0], /a\/x/);
  assert.match(asked[1], /c\/x/);
  assert.deepEqual(f.work.tabs, [b, c, d]);
  assert.equal(f.work.tabs[f.work.active], b);
  assert.equal(f.workDrafts.has(a.path), false);
  assert.equal(f.workDrafts.get(c.path).text, "新");
});

for (const reason of ["在存", "写失败", "又改了", "保留签被替换", "被关签被替换"]) {
  test(`批量关签中止：${reason}`, async () => {
    const f = fixture(
      () => true,
      async () => {
        if (reason === "写失败") throw Error("只读");
        if (reason === "又改了") draft.text += "字";
        if (reason === "保留签被替换") f.work.tabs[1] = { ...b };
        if (reason === "被关签被替换") f.work.tabs[2] = { ...c };
        return { sig: "已存" };
      }
    );
    const [, b, c, d] = f.tabs,
      draft = f.dirty(c);
    if (reason === "在存") draft.saving = true;
    await f.workCloseTabs([c, d], b);
    assert.equal(f.work.tabs.length, 4);
    assert.equal(f.workDrafts.get(c.path), draft);
  });
}

test("保存后只关菜单当时选中的签，不动后来打开的同位签或同路径原稿", async () => {
  const f = fixture(
    () => true,
    async () => {
      f.work.tabs[3] = { ...d };
      return { sig: "已存" };
    }
  );
  const [a, b, c, d] = f.tabs;
  a.diff = true;
  const original = f.dirty(a);
  f.dirty(c);
  await f.workCloseTabs([a, c, d], b);
  assert.deepEqual(f.work.tabs, [b, d]);
  assert.notEqual(f.work.tabs[1], d);
  assert.equal(f.workDrafts.get(a.path), original);
  assert.equal(f.workDrafts.has(c.path), false);
});
