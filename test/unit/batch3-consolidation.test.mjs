import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const { outsideWorkWriteWhy, screenStoreCommand } = require("../../server/sandbox.js");

test("rootScope aborts prior signal and notifies reset hooks on switch or direct mutation", () => {
  let resets = 0;
  const app = load([
    "bootstrap",
    "onRootReset",
    "resetRootScope",
    "syncRootScope",
    "currentRootSignal",
    "isRootCurrent",
    "setRoot: r => { bootstrap.store = r; }"
  ]);
  app.onRootReset(() => {
    resets += 1;
  });
  const rootA = { root: "A" };
  app.setRoot(rootA);
  const sigA = app.currentRootSignal();
  assert.equal(sigA.aborted, false);
  // 首次见到根只记录身份，不误触发重置
  assert.equal(resets, 0);
  assert.equal(app.isRootCurrent(rootA), true);

  // 直接改写 bootstrap.store 后 syncRootScope 自动中止旧信号并触发钩子
  const rootB = { root: "B" };
  app.setRoot(rootB);
  const sigB = app.currentRootSignal();
  assert.equal(sigA.aborted, true);
  assert.equal(sigB.aborted, false);
  assert.equal(resets, 1);
  assert.equal(app.isRootCurrent(rootA), false);
  assert.equal(app.isRootCurrent(rootB), true);

  // 显式 resetRootScope 同样触发清理
  app.resetRootScope();
  assert.equal(sigB.aborted, true);
  assert.equal(resets, 2);
});

test("onChatPersisted fans out saved conversation id to registered hooks", () => {
  const seen = [];
  const app = load(["onChatPersisted", "notifyChatPersisted"]);
  const off = app.onChatPersisted(id => seen.push(`a:${id}`));
  app.onChatPersisted(id => seen.push(`b:${id}`));
  app.notifyChatPersisted("c1");
  off();
  app.notifyChatPersisted("c2");
  assert.deepEqual(seen, ["a:c1", "b:c1", "b:c2"]);
});

test("storeBridge aborts in-flight call when root switches mid-request", async () => {
  let seenSignal = null;
  const app = load([
    "storeBridge",
    "bootstrap",
    "resetRootScope",
    "setBridge: fn => { bridge = fn; }",
    "setRoot: r => { bootstrap.store = r; }"
  ]);
  app.setRoot({ root: "A" });
  app.setBridge((_path, _payload, signal) => {
    seenSignal = signal;
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    });
  });
  const inflight = app.storeBridge("/api/timer/wait", {});
  app.setRoot({ root: "B" });
  app.resetRootScope();
  assert.equal(seenSignal.aborted, true);
  await assert.rejects(() => inflight, { name: "AbortError" });
});

test("walkStatementsWithCwd keeps redirect checks on old cwd and tracks pushd/popd", () => {
  const win = process.platform === "win32";
  const workdir = win ? "C:\\proj" : "/proj";
  const storeRoot = win ? "C:\\yan" : "/yan";
  // cd 后重定向写到目录外应被拦下
  const outside = win
    ? outsideWorkWriteWhy("pushd C:\\outside; echo hi > a.txt; popd", { workdir, platform: "win32" })
    : outsideWorkWriteWhy("pushd /outside; echo hi > a.txt; popd", { workdir, platform: "posix" });
  assert.match(String(outside), /之外/);

  // 管道里的 cd 不污染外层目录
  const piped = win
    ? outsideWorkWriteWhy("cd C:\\outside | echo x; echo hi > local.txt", { workdir, platform: "win32" })
    : outsideWorkWriteWhy("cd /outside | echo x; echo hi > local.txt", { workdir, platform: "posix" });
  assert.equal(piped, null);

  // cd 到存储根上级后删根照常拦截
  const hitStore = win
    ? screenStoreCommand("cd C:\\; Remove-Item -Recurse yan", storeRoot, workdir)
    : screenStoreCommand("cd /; rm -rf yan", storeRoot, workdir);
  assert.match(String(hitStore), /拒绝/);
});
