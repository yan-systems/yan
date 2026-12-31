import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("展示根之外、缺件和旧根菜单都不带走目录", () => {
  const { work, workTreeItem, calls } = load([
    "work",
    "workTreeItem",
    `calls: (() => {
    const calls = []; workShowInTree = rel => calls.push(rel); return calls;
  })()`
  ]);
  Object.assign(work, { open: true, root: "/Note" });
  for (const path of ["/Notes/a", "/note/a", "/Note/../a", "/Note"]) assert.equal(workTreeItem(path), false);
  work.changeEntries.set("/Note/gone", { kind: "missing" });
  assert.equal(workTreeItem("/Note/gone"), false);
  const item = workTreeItem("/Note/a");
  work.rootRev++;
  item.run();
  assert.deepEqual(calls, []);
  workTreeItem("/Note/a").run();
  assert.deepEqual(calls, ["a"]);
});

test("目录定位只展开沿途，按 Windows 原名逐层找；迟到时不夺焦点", async t => {
  const { work, document, workShowInTree, opened } = load([
    "work",
    "document",
    "workShowInTree",
    `opened: (() => {
    const opened = [];
    workLoadBranch = async dir => {
      opened.push(dir);
      work.branches.set(dir,{ready:true,dirs:[{path:"Src"}]});
    };
    return opened;
  })()`
  ]);
  Object.assign(work, { open: true, root: "C:/Note", dirs: [{ path: "Docs" }, { path: "Other" }] });
  const old = document.querySelectorAll,
    active = document.activeElement,
    calls = [];
  t.after(() => {
    document.querySelectorAll = old;
    document.activeElement = active;
  });
  document.querySelectorAll = () => [
    {
      getAttribute: () => "C:/Note/Docs/Src/A.md",
      classList: { add() {} },
      addEventListener() {},
      focus: () => calls.push("focus"),
      scrollIntoView: () => calls.push("scroll")
    }
  ];
  const pending = workShowInTree("docs/src/a.md");
  document.activeElement = {};
  await pending;
  assert.deepEqual(opened, ["C:/Note/Docs"]);
  assert.deepEqual(calls, []);
  await workShowInTree("docs/src/a.md");
  assert.deepEqual(opened, ["C:/Note/Docs", "C:/Note/Docs/Src"]);
  assert.deepEqual([...work.expanded], opened);
  assert.deepEqual(calls, ["focus", "scroll"]);
});
