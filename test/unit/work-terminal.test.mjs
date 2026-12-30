import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("终端位置按提交时目录解析，不给网址、共享路径和输出里的标签开口", () => {
  const { workTerminalLinks: links } = load(["workTerminalLinks"]);
  assert.match(links("    at f (src/a.js:12:3)", "C:/one"), /data-run-file="C:\/one\/src\/a.js" data-line="12"/);
  assert.match(links("../lib/b.py:4", "/a/b"), /data-run-file="\/a\/lib\/b.py"/);
  assert.match(links(String.raw`C:\项目\说明.md:4`, "C:/one"), /data-run-file="C:\/项目\/说明.md"/);
  for (const s of ["//host/f.js:3", String.raw`\\host\a.js:4`, "https://example.com/f.js:2", "<img onerror=1>", "f.js:0"])
    assert.doesNotMatch(links(s, "C:/one"), /<button|<img/);
});

test("长输出只留末段，清屏后新片段不带回旧字", () => {
  const { work, workTerminalAppend: append } = load(["work", "workTerminalAppend"]);
  const run = { text: "", prompt: ">", command: "echo" };
  append({ ...run }, "prev");
  append(run, "a".repeat(60001));
  assert.equal(work.terminalRuns.length, 1);
  assert.equal(run.text.length, 60000);
  work.terminalRuns = [];
  append(run, "next");
  assert.equal(work.terminalRuns[0].text, "next");
});

function fixture() {
  return load([
    "work",
    "workRunCommand",
    "workTerminalCd",
    "workTerminalRecall",
    "workTerminalCancel",
    `setup: () => {
      bootstrap.work = { platform: "win32", shell: "PowerShell 7" };
      work.root = "C:/one";
      work.open = false;
      const calls = [];
      let release;
      bridge = async (route, body) => {
        calls.push({route, body});
        if (route.endsWith("terminal-dir")) return {workdir:"C:/one/sub"};
        if (route.endsWith("/run")) return {id:"bg1", key:"unique", running:true, stdout:"first\\n"};
        if (body.stop) return {running:false, exitCode:1};
        return new Promise(resolve => { release = resolve; });
      };
      return {calls, finish: () => release({running:false, exitCode:0, stdout:"second\\n"})};
    }`
  ]);
}

test("终端增量接收输出、cd 只改自己的落脚处", async () => {
  const f = fixture(),
    { calls, finish } = f.setup();
  await f.workRunCommand('cd "sub"');
  assert.equal(f.work.terminalDir, "C:/one/sub");
  assert.equal(f.work.root, "C:/one");
  const pending = f.workRunCommand("echo test");
  await Promise.resolve();
  assert.match(f.work.terminalRuns.at(-1).text, /first/);
  assert.doesNotMatch(f.work.terminalRuns.at(-1).text, /second/);
  assert.equal(calls[1].body.workdir, "C:/one/sub");
  assert.equal(calls[1].body.terminal, true);
  assert.equal(calls[2].body.key, "unique");
  finish();
  await pending;
  assert.match(f.work.terminalRuns.at(-1).text, /second/);
  assert.match(f.work.terminalRuns.at(-1).status, /退出码：0/);
  assert.equal(f.work.command, null);
});

test("命令历史恢复未提交草稿，复合命令不冒充持久 cd", async () => {
  const f = fixture();
  f.setup();
  await f.workRunCommand("cd sub");
  const input = { value: "draft", setSelectionRange() {} };
  f.workTerminalRecall(-1, input);
  assert.equal(input.value, "cd sub");
  f.workTerminalRecall(1, input);
  assert.equal(input.value, "draft");
  assert.equal(f.workTerminalCd('cd "a b"'), "a b");
  assert.equal(f.workTerminalCd("cd .."), "..");
  assert.equal(f.workTerminalCd("cd sub; echo test"), null);
  assert.equal(f.workTerminalCd("cd $HOME"), null);
});

test("换根时取消用户终端指令，旧回报不落到新工作区", async () => {
  const f = fixture(),
    { calls, finish } = f.setup();
  const pending = f.workRunCommand("echo test");
  await Promise.resolve();
  f.workTerminalCancel();
  f.work.terminalRuns = [];
  finish();
  await pending;
  assert.equal(f.work.terminalRuns.length, 0);
  assert.equal(f.work.command, null);
  assert.equal(calls.at(-1).body.stop, true);
  assert.equal(calls.at(-1).body.key, "unique");
});
