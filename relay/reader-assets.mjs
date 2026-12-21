// 供装配看台的宿主选用。直接取原页的排版段，不带 support.js、模型配置或原页资源地址。
import { readFileSync } from "node:fs";
import { stylesAt } from "../server/build.js";

export function readerAssets() {
  const files = new Map();
  for (const name of ["index.mjs", "channel.mjs", "session.mjs", "frame.mjs", "paint.mjs", "paper.css"]) {
    files.set("/reader/" + name, readFileSync(new URL("./reader/" + name, import.meta.url), "utf8"));
  }
  const shared = stylesAt([
    "00-base.css",
    "30-chat/00-thread.css",
    "30-chat/40-markdown.css",
    "40-content.css",
    "90-motion-responsive.css"
  ]);
  files.set("/reader/paper.css", shared + "\n" + files.get("/reader/paper.css"));
  return files;
}
