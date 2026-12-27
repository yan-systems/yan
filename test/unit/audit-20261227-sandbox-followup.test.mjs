// 2026-12-27 定期体检 Batch B 回归测试：server/sandbox.js（跟进 PR #720）
import test from "node:test";
import assert from "node:assert/strict";
import sandbox from "../../server/sandbox.js";

const { screenStoreCommand } = sandbox;

const WIN_ROOT = "C:\\u\\.yan";
const WIN_WORK = "C:\\u\\.yan\\work";
const POSIX_ROOT = "/home/u/.yan";
const POSIX_WORK = "/home/u/.yan/work";

test("Rename-Item 纳入 MOVE_PROGRAM：删/改存储根拦截，工作目录内改名放行", () => {
  assert.match(screenStoreCommand("Rename-Item .. evil", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("Rename-Item -Path .. -NewName evil", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("Rename-Item .yan .yan2", WIN_ROOT, "C:\\u") || "", /拒绝/);
  assert.match(screenStoreCommand('Re"name"-Item .. evil', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.equal(screenStoreCommand("Rename-Item ./a.txt ./b.txt", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("Rename-Item -Path .\\a.txt -NewName b.txt", WIN_ROOT, WIN_WORK), null);
});

test("globCovers 字符类：拦下 [配]置.json / 配置.js[o]n / [!a]置.json / 范围与大小写，放行未命中与未闭合 [", () => {
  // Windows 与 POSIX 均须拦截
  assert.match(screenStoreCommand("type ..\\[配]置.json", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("type ..\\配置.js[o]n", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("type ..\\[!a]置.json", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("type ..\\[^a]置.json", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('type "..\\[a-z]hatgpt 登录.json"', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('type "..\\[A-Z]*登录.json"', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("cat ../[配]置.json", POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("cat ../配置.js[o]n", POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("cat ../[!a]置.json", POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('cat "../[a-z]hatgpt 登录.json"', POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("cat ../配[\\x置].json", POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("cat ../[\\]配]置.json", POSIX_ROOT, POSIX_WORK) || "", /拒绝/);

  // 排除项、不匹配区间与畸形未闭合 [ 应放行（视为字面量 [）
  assert.equal(screenStoreCommand("type ..\\[!配]置.json", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("type ..\\[^配]置.json", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("type ..\\[a-z].json", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("type ..\\[0-9]hatGPT 登录.json", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("type ..\\[配*.json", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("type ..\\[配置.jso?", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("cat ../[配*.json", POSIX_ROOT, POSIX_WORK), null);
  assert.equal(screenStoreCommand("cat ../[配置.jso?", POSIX_ROOT, POSIX_WORK), null);
  assert.equal(screenStoreCommand("cat ../[a-z].json", POSIX_ROOT, POSIX_WORK), null);
  // 畸形未闭合 [ 但文本含字面「配置.json」且位于存储根内时，仍由前置字面名守卫拦下
  assert.match(screenStoreCommand("type ..\\[配置.json", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("cat ../[配置.json", POSIX_ROOT, POSIX_WORK) || "", /拒绝/);

  // 线性时间：长重复通配不得触发回溯卡顿
  const evil = "a*".repeat(30) + "b";
  assert.equal(screenStoreCommand(`cat ../${evil}`, POSIX_ROOT, POSIX_WORK), null);
  assert.equal(screenStoreCommand(`cat ../${"[".repeat(200)}配*.json`, POSIX_ROOT, POSIX_WORK), null);
});

test("storeTreeWhy 按调用点跟踪 cwd：变量与 -ArgumentList 脚本在 cd ../.. 后拦截，cd sub 下放行", () => {
  assert.match(screenStoreCommand("$s = 'Remove-Item -Recurse .yan'; cd ../.. && powershell -c $s", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('$s = \'Remove-Item -Recurse .yan\'; cd ../.. && powershell -c "$s"', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(
    screenStoreCommand(
      "$a = @('-Command', 'Remove-Item -Recurse .yan'); cd ../..; Start-Process powershell -ArgumentList $a",
      WIN_ROOT,
      WIN_WORK
    ) || "",
    /拒绝/
  );
  assert.match(
    screenStoreCommand("cd ../..; Start-Process powershell -ArgumentList '-Command', 'Remove-Item -Recurse .yan'", WIN_ROOT, WIN_WORK) ||
      "",
    /拒绝/
  );
  // 同一脚本先后在不同 cwd 下执行：先安全后越界，不能被去重吞掉
  assert.match(
    screenStoreCommand(
      "$s = 'Remove-Item -Recurse .yan'; cd sub && powershell -c $s; cd ../../.. && powershell -c $s",
      WIN_ROOT,
      WIN_WORK
    ) || "",
    /拒绝/
  );
  // 子目录内同名 .yan 非存储根，放行
  assert.equal(screenStoreCommand("$s = 'Remove-Item -Recurse .yan'; cd sub && powershell -c $s", WIN_ROOT, WIN_WORK), null);
  assert.equal(
    screenStoreCommand("cd sub; Start-Process powershell -ArgumentList '-Command', 'Remove-Item -Recurse .yan'", WIN_ROOT, WIN_WORK),
    null
  );
});

test("storeTreeWhy 解码带引号/转义的嵌套壳与 PowerShell 双写引号", () => {
  assert.match(screenStoreCommand('ba"sh" -c "rm -rf .."', POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('ba"sh" -lc "rm -rf .."', POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('ba"sh" -o pipefail -c "rm -rf .."', POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('ba"sh" -c -- "rm -rf .."', POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('s\\h -c "rm -rf .."', POSIX_ROOT, POSIX_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('p"wsh" -c "Remove-Item -Recurse .."', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('p"wsh" -NoProfile -Command "Remove-Item -Recurse .."', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("p\"wsh\" -c 'Remove-Item ''..'''", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('c"m"d /c "rd /s /q .."', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("powershell -c 'Remove-Item ''..'''", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('powershell -c "Remove-Item "".."""', WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand("powershell -c 'Remove-Item ''..'' -Recurse'", WIN_ROOT, WIN_WORK) || "", /拒绝/);
  assert.match(screenStoreCommand('powershell -c "Remove-Item "".."" -Recurse"', WIN_ROOT, WIN_WORK) || "", /拒绝/);

  // 良性等价命令放行
  assert.equal(screenStoreCommand('ba"sh" -c "echo ok"', POSIX_ROOT, POSIX_WORK), null);
  assert.equal(screenStoreCommand('ba"sh" -c "echo ok" "rm -rf .."', POSIX_ROOT, POSIX_WORK), null);
  assert.equal(screenStoreCommand('p"wsh" -c "Remove-Item -Recurse ./build"', WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand('p"wsh" -File foo.ps1 -c "Remove-Item -Recurse .."', WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand("powershell -c 'Remove-Item ''./build'''", WIN_ROOT, WIN_WORK), null);
  assert.equal(screenStoreCommand('powershell -c "Remove-Item ""./build"""', WIN_ROOT, WIN_WORK), null);
});
