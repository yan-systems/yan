// 游目下载卡住后：等进程结束，仍须保留 stalled 标志，才能清目录锁、换源重试。
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { runInstall } = createRequire(import.meta.url)("../../server/stage.js");

test("下载停滞杀掉进程后仍按 stalled 退回", async () => {
  await assert.rejects(
    runInstall(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {}, process.cwd(), { stall: 100 }),
    error => error.stalled === true && error.message === "下载卡住了"
  );
});

test("安装正常退出与普通失败不误标停滞", async () => {
  assert.equal(await runInstall(process.execPath, ["-e", "console.log('done')"], {}, process.cwd()), "done" + "\n");
  await assert.rejects(
    runInstall(process.execPath, ["-e", "process.exit(3)"], {}, process.cwd()),
    error => !error.stalled && error.message === "退出码 3"
  );
});
