import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("工作区改动以原步骤落脚处归并，不拿现目录猜旧路径", () => {
  const f = load(["workChangedFiles", "changeStats", "setChat: chat => { currentConversation = () => chat; }"]);
  const step = (root, file, created = false) => ({
    status: "done",
    root,
    change: { path: file, created }
  });
  const chat = {
    workdir: "/new",
    messages: [
      { role: "assistant", id: "old", steps: [step("/old", "historical.txt")] },
      {
        role: "assistant",
        id: "new",
        status: "streaming",
        steps: [
          step("/old", "same.txt", true),
          step("/new", "same.txt"),
          step("/new", "/old/same.txt"),
          step("", "unknown.txt"),
          step("", "/absolute.txt")
        ]
      }
    ]
  };
  f.setChat(chat);
  assert.deepEqual(f.workChangedFiles(), [
    { path: "/old/same.txt", created: true },
    { path: "/new/same.txt", created: false },
    { path: "unknown.txt", created: false },
    { path: "/absolute.txt", created: false }
  ]);
  const rows = f.workChangedFiles();
  const stats = f.changeStats(chat.messages[1]);
  const paths = rows.map(row => row.path);
  const statPaths = stats.files.map(file => file.path);
  assert.deepEqual(paths, statPaths);
});

test("同一目录换对话只换改动归属，不重置页签与展开；换到别的目录才换根", () => {
  const f = load([
    "work",
    "workFollowConversation",
    `setup: () => {
      let chat = { id: "甲一", workdir: "/x" };
      currentConversation = () => chat;
      work.root = "/x";
      work.context = { id: "甲一", root: "/x" };
      work.tabs = [{ path: "/x/keep.md", diff: false, raw: false, pinned: true }];
      work.active = 0;
      work.expanded = new Set(["/x/子"]);
      return next => { chat = next; };
    }`,
    `rootSets: () => {
      const sets = [];
      workSetRoot = root => sets.push(root);
      return sets;
    }`
  ]);
  const setChat = f.setup();
  const rootSets = f.rootSets();
  // 同一目录换到另一段：调用方要换「改动」所属，但树、页签与展开都留着
  setChat({ id: "甲二", workdir: "/x" });
  assert.equal(f.workFollowConversation(), true);
  assert.deepEqual(rootSets, []);
  assert.deepEqual(
    f.work.tabs.map(tab => tab.path),
    ["/x/keep.md"]
  );
  assert.equal(f.work.active, 0);
  assert.deepEqual([...f.work.expanded], ["/x/子"]);
  assert.deepEqual(f.work.context, { id: "甲二", root: "/x" });
  // 换到别的目录：才换根
  setChat({ id: "乙一", workdir: "/y" });
  assert.equal(f.workFollowConversation(), true);
  assert.deepEqual(rootSets, ["/y"]);
  // 同一段重画：不做事
  assert.equal(f.workFollowConversation(), false);
});

test("开始新答立即清掉旧答改动及 diff 页签，普通文件页签保留并接着选中", async () => {
  const f = load([
    "work",
    "workRefresh",
    "workSyncChangeReply",
    "workChangeRows",
    `setup: () => {
      const chat = { messages: [{ id: "old", role: "assistant", status: "complete", steps: [
        { status: "done", change: { path: "/old.txt", added: 1, removed: 0 } }
      ] }] };
      currentConversation = () => chat;
      workPaint = () => {};
      workCloseViewer = () => {};
      bridge = async () => ({ kind: "file" });
      work.mode = "changes";
      return chat;
    }`
  ]);
  const chat = f.setup();
  await f.workRefresh();
  const paths = () => f.workChangeRows().map(row => row.path);
  assert.deepEqual(paths(), ["/old.txt"]);
  f.work.tabs = [
    { path: "/keep.txt", diff: false },
    { path: "/old.txt", diff: true }
  ];
  f.work.active = 1;
  chat.messages.push({ id: "new", role: "assistant", status: "streaming", steps: [] });
  assert.equal(f.workSyncChangeReply(), true);
  assert.deepEqual(f.workChangeRows(), []);
  const tabPaths = f.work.tabs.map(tab => tab.path);
  assert.deepEqual(tabPaths, ["/keep.txt"]);
  // 撤掉的正是当前那张 diff：接着选中最近的普通页签，别把内容区留空（只在同一棵树里换答时如此，换根仍清空）
  assert.equal(f.work.active, 0);
  assert.equal(f.work.tabs[f.work.active].path, "/keep.txt");
  chat.messages[1].steps.push({ status: "done", change: { path: "/new.txt", added: 1, removed: 0 } });
  await f.workRefresh();
  assert.deepEqual(paths(), ["/new.txt"]);
  chat.messages[1].status = "complete";
  assert.equal(f.workSyncChangeReply(), false);
});

test("目录树按当前答的绝对路给各层件图上色，刷新、换答、同根换对话不留旧色", async () => {
  const f = load([
    "work",
    "workRefresh",
    "workSyncConversation",
    `setup: () => {
      let chat, html;
      currentConversation = () => chat;
      work.open = true;
      workPaint = () => { html = workRowParts(workRows()).map(part => part.html()).join(""); };
      bridge = async (api, {root}) => {
        if (api !== "/api/archive/list") throw Error(api);
        return {
          dirs: root === "/P" ? [{ name: "子", path: "子" }] : [],
          entries: [{ name: "同名.md", path: "同名.md", modifiedAt: "2026-12-30" }]
        };
      };
      return { html: () => html, set: value => { chat = value; } };
    }`
  ]);
  const ui = f.setup(),
    step = (root, created = false) => ({ status: "done", root, change: { path: "同名.md", created } }),
    chat = {
      id: "甲",
      workdir: "/P",
      messages: [
        { role: "assistant", id: "old", steps: [step("/P", true)] },
        { role: "assistant", id: "now", status: "streaming", steps: [step("/p", true), step(""), step("/P/子", true)] }
      ]
    };
  ui.set(chat);
  f.workSyncConversation();
  f.work.expanded.add("/P/子");
  await f.workRefresh();
  const states = () =>
    ui
      .html()
      .split('data-work-file="')
      .slice(1)
      .flatMap(row => {
        const state = /data-state="(add|mod)"/.exec(row);
        return state ? [[row.split('"')[0], state[1]]] : [];
      });
  assert.deepEqual(states(), [["/P/子/同名.md", "add"]]);
  chat.messages[1].steps.push(step("/P"), step("/P/子"));
  await f.workRefresh(true);
  assert.deepEqual(states(), [
    ["/P/子/同名.md", "add"],
    ["/P/同名.md", "mod"]
  ]);
  chat.messages[1].status = "complete";
  chat.messages.push({ role: "assistant", id: "next", status: "streaming", steps: [] });
  f.workSyncConversation();
  assert.deepEqual(states(), []);
  ui.set({ id: "乙", workdir: "/P", messages: [chat.messages[0]] });
  f.workSyncConversation();
  assert.deepEqual(states(), [["/P/同名.md", "add"]]);
});

test("目录件图按 Windows 与共享路径语义认同一件，新建后又改仍为新建", () => {
  const f = load(["workRowHtml", "setChat: chat => { currentConversation = () => chat; }"]);
  for (const root of ["C:/Work", "//Host/Share/Work"]) {
    const steps = [root, root.toLowerCase()].map((dir, index) => ({
      status: "done",
      root: dir,
      change: { path: "a.txt", created: index === 0 }
    }));
    f.setChat({ messages: [{ role: "assistant", steps }] });
    const row = dir => f.workRowHtml({ path: `${dir}/A.txt`, name: "A.txt", dir: false });
    assert.match(row(root.toUpperCase()), /data-state="add"/);
    assert.doesNotMatch(row(root + "2"), /data-state=/);
  }
});
