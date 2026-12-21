import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { isShareRoot } = require("../../server/work/preview.js");

test("共享的根本身不可作预览的根，共享下的子目录照常", () => {
  // UNC 工作根（resolveWorkdir 接受）以及它下面的目录：可以开预览
  assert.equal(isShareRoot("\\\\nas\\share\\proj"), false);
  assert.equal(isShareRoot("\\\\nas\\share\\proj\\sub"), false);
  assert.equal(isShareRoot("//nas/share/proj"), false);
  // 共享的根本身：整张共享盘，不给开预览
  assert.equal(isShareRoot("\\\\nas\\share"), true);
  assert.equal(isShareRoot("\\\\nas\\share\\"), true);
  assert.equal(isShareRoot("//nas/share"), true);
  // 本机目录不受这条判据影响（盘符根与 POSIX 根另由 realRoot === path.parse(realRoot).root 挡）
  assert.equal(isShareRoot("C:\\proj"), false);
  assert.equal(isShareRoot("C:\\"), false);
  assert.equal(isShareRoot("/home/me/proj"), false);
  assert.equal(isShareRoot(""), false);
});
