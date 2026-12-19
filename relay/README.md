# 远程看台 · 转接站

只有后端。Pages 网关 `pages/_worker.js` 把原请求交给内部 Worker `worker.mjs`，不重写 URL、Origin 或握手子协议，不接管连接。无页面、无生产依赖。

## 本机联调

从仓库根运行（Node 22.15+，建议 22 最新补丁或 24）。已有 Miniflare 的 `node_modules` 可由 `NODE_PATH` 指向，不必安装到本仓库。

```powershell
$env:NODE_PATH = (Resolve-Path '<已有依赖的目录>/node_modules').Path
node relay/local.mjs 8781
# 另一次独立运行：
node --test relay/relay.test.mjs relay/pair.test.mjs
```

`local.mjs` 只监听 `http://127.0.0.1:8781`（端口可改），同时启动网关和内部站；用 `ws://127.0.0.1:8781`，手机 Origin 必须是 `http://127.0.0.1:8781`，不能换成 localhost。Ctrl+C 退出，数据不保留。联调默认每半小时最多建 16 房。

## 接口

- 电脑 `POST /rooms`，无 Origin、空正文（直接 `fetch(base + "/rooms", { method: "POST" })`）。201 JSON `{room,desk,view,until}`；房号 32 位、两张站票各 64 位，均为独立随机小写十六进制；`until` 是开房后 30 分钟的 Unix 毫秒数。站票与端到端密钥无关，不放进 URL 或日志，不要把电脑票交给手机。
- 电脑 `new WebSocket(wsBase + "/h/" + room, ["yan1", desk, seat])`，Node 内置即可，**不带 Origin**。手机路径 `/v/<room>`，票换 `view`，**同源 Origin**。双方分别生成 64 位小写十六进制随机 `seat`，同一端重拨沿用。服务端只选 `yan1`。路径不带查询串。
- 两端到齐后，**仅电脑**收到文本 `pair`，此后才转二进制。每包电脑 1–262144 字节，手机 1–5000 字节，每条线突发 100 包、每秒补 40 包。每房双向合计 80 拨、4096 包、8 MiB；重拨不重置，期限不延长。
- 同端仍在线时，不同席位拒绝（409）；同席位新线接替，旧线 4001，对面 4000，等对面重拨重新配对。平常一端离开，另一端 4000。违规发包 4002。到期或包量超支 4003。**只有当前电脑线主动 `close(4003)` 才是整房撤销**；手机这样关闭只会断线。断网不保证关闭帧送达，不能把本机调用成功当作撤销回执。

原页和手机的接口、信任边界与回环启用条件见[后端契约](protocol.md)。
