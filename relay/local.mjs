// 本机联调用同一条 Pages → Worker → SQLite DO 链。通过 NODE_PATH 复用本机已有的 Miniflare。
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const { Miniflare, Log, LogLevel, convertV4MiniflareOptions = value => value } = createRequire(import.meta.url)("miniflare");
const file = name => fileURLToPath(new URL(name, import.meta.url));
const common = { modules: true, compatibilityDate: "2026-06-01" };

export function start(port, { inspect = false, gateway = {}, worker = {} } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("请指定本机端口");
  const SITE = `http://127.0.0.1:${port}`;
  return new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      // 回环不需要向外抓取 cf.json。
      cf: false,
      port,
      log: new Log(LogLevel.ERROR),
      unsafeInspectDurableObjects: inspect,
      workers: [
        {
          ...common,
          name: "gate",
          scriptPath: file("pages/_worker.js"),
          bindings: { SITE },
          serviceBindings: { STATION: "relay" },
          ...gateway
        },
        {
          ...common,
          name: "relay",
          scriptPath: file("worker.mjs"),
          bindings: { SITE, ROOMS_PER_30M: "16" },
          durableObjects: { STATIONS: { className: "Station", useSQLite: true } },
          ...worker
        }
      ]
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mf = start(Number(process.argv[2] ?? 8781));
  try {
    console.log(`本机转接站：${await mf.ready}`);
    process.once("SIGINT", () => mf.dispose());
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}
