// 热路径的 1 秒检查节流取单调时钟：系统时间被回拨之后差值为负，若用 Date.now() 会把缓存当成「刚检查过」一直不刷新
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fork } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// Node 22 在 Windows 上对含中文的源路径调 fs.cpSync 会崩（0xC0000409），自己走一遍目录
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name),
      target = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else fs.copyFileSync(source, target);
  }
}

function request(port, method, route, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    // 桥接按配置的 YAN_PORT 验 Host；测试的实际端口由系统分配。
    const req = http.request({ port, host: "127.0.0.1", path: route, method, headers: { Host: "127.0.0.1:0", ...headers } }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("热路径 1 秒节流用单调时钟：系统时间回拨后缓存仍会过期", async () => {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "yan-hot-clock-"))),
    marker = path.join(temp, "clock-rollback");
  // 只带桥接启动与拼接所需的几棵目录，避免碰真实源码的 mtime
  for (const name of ["server", "src", "prompts", "skills"]) copyTree(path.join(root, name), path.join(temp, name));
  fs.mkdirSync(path.join(temp, "web"));
  for (const name of ["server.js", "package.json"]) fs.copyFileSync(path.join(root, name), path.join(temp, name));
  // 探针：一出现标记文件，服务进程里的 Date.now() 就倒退一小时；监听成功后把实际端口交回父进程
  fs.writeFileSync(
    path.join(temp, "probe.cjs"),
    `const fs = require("node:fs");
const realNow = Date.now;
const marker = process.env.YAN_TEST_CLOCK_MARKER;
Date.now = () => realNow() - (marker && fs.existsSync(marker) ? 3600000 : 0);
const listen = require("node:http").Server.prototype.listen;
require("node:http").Server.prototype.listen = function (...args) {
  this.once("listening", () => process.send(this.address().port));
  return listen.apply(this, args);
};
require("./server.js");
`
  );
  const signal = AbortSignal.timeout(15000);
  const child = fork(path.join(temp, "probe.cjs"), [], {
    cwd: temp,
    env: {
      ...process.env,
      YAN_HOME: path.join(temp, ".yan"),
      YAN_PORT: "0",
      YAN_BUILTIN_SKILLS: "",
      YAN_TEST_CLOCK_MARKER: marker
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
  const exited = once(child, "exit");
  try {
    const port = await Promise.race([
      once(child, "message", { signal }).then(([value]) => value),
      exited.then(([code]) => {
        throw Error(`测试桥接早退：${code}`);
      })
    ]);
    // 启动后改过的桥接文件：头一回问就该报 stale（初始节流点须是不成立的，单调时钟从很小的值起也一样）
    const touched = path.join(temp, "server", "http.js"),
      original = fs.statSync(touched);
    const future = new Date(Date.now() + 60000);
    fs.utimesSync(touched, future, future);
    const first = await request(port, "GET", "/api/bootstrap");
    const boot1 = JSON.parse(first.body);
    assert.equal(first.status, 200);
    assert.equal(boot1.stale, true, "启动后改过的文件应报 stale");

    const script1 = await request(port, "GET", "/support.js"),
      etag1 = script1.headers.etag;
    assert.equal(script1.status, 200);
    assert.ok(etag1 && script1.body.length > 0);

    // 恢复文件时间、倒退服务时钟，再改一段源码：三个节流缓存都过了 1 秒就都得重新算
    fs.utimesSync(touched, original.atime, original.mtime);
    fs.writeFileSync(marker, "1");
    fs.appendFileSync(path.join(temp, "src", "00-i18n.js"), "\n// clock-rollback-probe\n");
    await sleep(1100);

    const boot2 = JSON.parse((await request(port, "GET", "/api/bootstrap")).body);
    assert.equal(boot2.stale, false, "时钟回拨后 stale 缓存仍应过期并重新检查");
    assert.notEqual(boot2.bundle, boot1.bundle, "时钟回拨后 bundle 指纹仍应随源码更新");

    const script2 = await request(port, "GET", "/support.js", { headers: { "If-None-Match": etag1 } });
    assert.equal(script2.status, 200, "旧 ETag 不该在时钟回拨后仍命中 304");
    assert.notEqual(script2.headers.etag, etag1);
    assert.ok(script2.body.includes("clock-rollback-probe"));
  } finally {
    child.kill();
    await exited;
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
