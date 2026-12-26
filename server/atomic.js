// 言 · 桥接 · 原子替换与临时名共用的零依赖原语（供 server/http.js 与 server/work/atomic.js 复用）
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { stripIllegalNameChars } = require("./fs-names.js");

// Windows 上目标文件被索引器、杀毒程序或同步盘短暂打开时，rename 会回 EPERM / EACCES / EBUSY
const TRANSIENT_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const MAX_RENAME_RETRIES = 3;
const retryDelayMs = attempt => 15 * 2 ** attempt;
const isTransientRenameError = (error, attempt) => attempt < MAX_RENAME_RETRIES && TRANSIENT_RENAME_CODES.has(error?.code);

// 临时文件名净化：剥离 Windows ADS 冒号等非法字符并截断基名（避免合法的 214–255 字符文件名触发 ENAMETOOLONG）
function atomicTempPath(target, suffix) {
  const base = stripIllegalNameChars(path.basename(target), "_").slice(0, 100);
  return path.join(path.dirname(target), `.${base}.${suffix}.tmp`);
}

function replaceFileSync(temp, file) {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      if (!isTransientRenameError(error, attempt)) throw error;
      Atomics.wait(wait, 0, 0, retryDelayMs(attempt));
    }
  }
}

async function replaceFileAsync(temp, file, signal, verify) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    if (verify && !(await verify())) throw Object.assign(Error("原件在保存途中被别处改动"), { code: "YAN_STALE" });
    signal?.throwIfAborted();
    try {
      return await fs.promises.rename(temp, file);
    } catch (error) {
      if (!isTransientRenameError(error, attempt)) throw error;
      await new Promise(resolve => setTimeout(resolve, retryDelayMs(attempt)));
    }
  }
}

module.exports = {
  atomicTempPath,
  replaceFileSync,
  replaceFileAsync
};
