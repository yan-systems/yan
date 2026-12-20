// 两套测试共用隔离的真桥接与原页总线；默认用轻量回环站，也可接入本机 workerd。
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { station } from "./remote-peer.mjs";

export async function bridge(t, { enable = true, origin } = {}) {
  const site = origin ? null : await station();
  const dir = fileURLToPath(new URL("../.tmp/", import.meta.url));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(dir, "remote-")),
    root = path.join(tmp, "A", ".yan");
  fs.mkdirSync(root, { recursive: true });
  const env = {
    ...process.env,
    YAN_PORT: "0",
    YAN_HOME: root,
    YAN_BUILTIN_SKILLS: "",
    YAN_RELAY_PORT: enable ? new URL(origin ?? site.origin).port : ""
  };
  const child = fork(fileURLToPath(new URL("../helpers/listening-bridge.cjs", import.meta.url)), [], {
    env,
    stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
  const exited = once(child, "exit"),
    controller = new AbortController(),
    signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
  t.after(async () => {
    controller.abort();
    site?.close();
    child.kill();
    await exited;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  });
  const [port] = await once(child, "message", { signal });
  function request(url, body, headers = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, path: url, method: body ? "POST" : "GET", headers: { Host: "127.0.0.1:0", ...headers }, signal },
        resolve
      );
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  async function post(url, body, expected = 202, headers) {
    const res = await request(url, body, headers);
    let text = "";
    for await (const chunk of res) text += chunk;
    assert.equal(res.statusCode, expected, text);
    return JSON.parse(text);
  }
  let job = 0;
  async function tab(name) {
    const stream = await request("/api/bus?page=" + name);
    assert.equal(stream.statusCode, 200);
    const lines = createInterface({ input: stream });
    lines.on("error", () => lines.close());
    const iterator = lines[Symbol.asyncIterator]();
    async function read(id, type) {
      for (;;) {
        const { value, done } = await iterator.next();
        assert.ok(!done, "事件流提早结束");
        if (!value.startsWith("data: ")) continue;
        const e = JSON.parse(value.slice(6));
        assert.equal(e.id, id, "不应多投、跨页投或丢失次序");
        assert.equal(e.t, type);
        return e;
      }
    }
    // 短请求的回执和长作业的事件可以交错。调用方只在已读完前一批事件后发短请求。
    async function call(action, data = {}, status = 200) {
      const id = String(++job);
      await post("/api/bus/send", {
        page: name,
        id,
        path: "/api/remote/" + action,
        body: JSON.stringify({ root, conversation: "river", ...data })
      });
      assert.equal((await read(id, "head")).status, status);
      const next = async () => JSON.parse((await read(id, "data")).text);
      if (action === "open" && status === 200) return { next, id };
      const answer = await next();
      await read(id, "end");
      return answer;
    }
    return { call, read, stream, name };
  }
  return { site, tab, root, tmp, post };
}
