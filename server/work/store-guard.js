// 言 · 桥接 · 存储根保护守卫：统一按字面路径与规范化真实路径双道核查，防链接与根自身绕过
// 依赖 sandbox.js 与 paths.js（单向 DAG，无循环依赖）
"use strict";
const sandbox = require("../sandbox.js");
const { canonicalPath } = require("./paths.js");

/** @param {string} storage @returns {Promise<{ raw: string, real: string } | null>} */
async function resolveStoreScope(storage) {
  if (!storage) return null;
  const real = await canonicalPath(storage).catch(() => storage);
  return { raw: storage, real };
}

/**
 * 同步核查一个目标路径是否命中存储根保护（配置/备份/登录，或可选的根本身）。命中则返回拒绝原因。
 * @param {string} target
 * @param {{ raw: string, real: string } | null} scope
 * @param {{ realTarget?: string, rootToo?: boolean }} [options]
 */
function storePathGuard(target, scope, { realTarget = "", rootToo = false } = {}) {
  if (!scope?.raw) return null;
  const hit =
    sandbox.screenStorePath(target, scope.raw) ||
    (scope.real ? sandbox.screenStorePath(target, scope.real) : null) ||
    (realTarget &&
      (sandbox.screenStorePath(realTarget, scope.raw) || (scope.real ? sandbox.screenStorePath(realTarget, scope.real) : null)));
  if (hit) return hit;
  if (!rootToo) return null;
  return (
    sandbox.screenStoreRoot(target, scope.raw) ||
    (scope.real ? sandbox.screenStoreRoot(target, scope.real) : null) ||
    (realTarget &&
      (sandbox.screenStoreRoot(realTarget, scope.raw) || (scope.real ? sandbox.screenStoreRoot(realTarget, scope.real) : null))) ||
    null
  );
}

/**
 * 异步核查目标路径；若命中存储根保护则抛错。
 * @param {string} target
 * @param {string} storage
 * @param {{ rootToo?: boolean, realTarget?: string }} [options]
 */
async function assertNotStorePath(target, storage, { rootToo = false, realTarget = "" } = {}) {
  const scope = await resolveStoreScope(storage);
  if (!scope) return;
  const real = realTarget || (await canonicalPath(target).catch(() => target)),
    guarded = storePathGuard(target, scope, { realTarget: real, rootToo });
  if (guarded) throw Error(guarded);
}

module.exports = { resolveStoreScope, storePathGuard, assertNotStorePath };
