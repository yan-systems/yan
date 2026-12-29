import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, "..", "..");
const { McpClient } = require("../../server/mcp/client.js");
const { createTransport } = require("../../server/mcp/transports.js");

test("默认外观设置：accent 留空以走明暗主题令牌，inkMotion 默认随系统，字体默认楷体", () => {
  const { defaults } = load(["defaults: () => defaultStore"]);
  const d = defaults();
  assert.equal(d.settings.accent, "");
  assert.equal(d.settings.inkMotion, "system");
  assert.equal(d.settings.font, "kai");
});

test("字体设置的默认档是楷体：没选过的行落在楷体上，认不得的字体照楷体画", () => {
  const { row, fallback } = load([
    `row: () => fontRow(),
     fallback: () => {
       store.settings.font = "没这一档";
       applyAppearance();
       return document.documentElement.dataset.font;
     }`
  ]);
  const prevGetComputed = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  try {
    assert.match(row(), /data-setting="font" data-value="kai" data-font="kai" class="active"/);
    assert.equal(fallback(), "kai");
    // 开页时 theme-boot 也得认「混排」，否则选过混排的会先按 :root 的楷体画一下
    assert.match(
      fs.readFileSync(path.join(ROOT, "web/theme-boot.js"), "utf8"),
      /\["mixed", "sans", "serif", "kai", "fangsong", "latin"\]\.includes\(settings\.font\)/
    );
  } finally {
    if (prevGetComputed === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = prevGetComputed;
  }
});

test("applyAppearance 对默认或空印色移除行内 --accent，自定义印色才写入", () => {
  const ops = [];
  const { run } = load([
    `run: () => {
      const style = document.documentElement.style;
      style.setProperty = (k, v) => { globalThis.__accentOps.push(["set", k, v]); };
      style.removeProperty = k => { globalThis.__accentOps.push(["remove", k]); };
      globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
      store.settings.accent = "";
      applyAppearance();
      store.settings.accent = "#9b5540";
      applyAppearance();
      store.settings.accent = "#536d62";
      applyAppearance();
    }`
  ]);
  const prevGetComputed = globalThis.getComputedStyle;
  globalThis.__accentOps = ops;
  try {
    run();
  } finally {
    delete globalThis.__accentOps;
    if (prevGetComputed === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = prevGetComputed;
  }
  assert.deepEqual(
    ops.filter(([, key]) => key === "--accent"),
    [
      ["remove", "--accent"],
      ["remove", "--accent"],
      ["set", "--accent", "#536d62"]
    ]
  );
});

test("foldTranscript 在译文前缀变化时仍保留上一份工作笔记", () => {
  globalThis.YAN_EN = {
    "你：{0}": "You: {0}",
    "用户：{0}": "User: {0}",
    "结果：{0}": "Result: {0}",
    "［工作笔记］\n{0}": "[Work note]\n{0}"
  };
  try {
    const ctx = load(["foldTranscript", "estimateText"]);
    const region = [
      { role: "user", content: "old question ".repeat(80) },
      { role: "assistant", content: "[Work note]\nkeep this note" },
      { role: "user", content: "follow up ".repeat(80) }
    ];
    const out = ctx.foldTranscript(region, 30);
    assert.match(out, /keep this note/);
    assert.doesNotMatch(out, /old question/);
  } finally {
    delete globalThis.YAN_EN;
  }
});

test("clepsydra 的 Esc 层级低于 settings 与 confirm，高于 side", () => {
  const { layers } = load(["layers: () => LAYERS"]);
  const byName = new Map(layers().map(layer => [layer.name, layer.rank]));
  assert.ok(byName.get("clepsydra") > byName.get("side"));
  assert.ok(byName.get("clepsydra") < byName.get("settings"));
  assert.ok(byName.get("clepsydra") < byName.get("confirm"));
});

test("McpClient.closeSync 优先调用 transport.closeSync，StdioTransport 提供 closeSync", () => {
  let called = "";
  const client = new McpClient({ name: "t", config: {}, version: "1", toolEnv: e => e });
  client.transport = {
    send: async () => {},
    close: () => {
      called = "async";
    },
    closeSync: () => {
      called = "sync";
    }
  };
  client.closeSync();
  assert.equal(called, "sync");
  const stdio = createTransport({ command: process.execPath, args: [] }, env => env);
  assert.equal(typeof stdio.closeSync, "function");
});

test("CSS 对比度与减少动态效果、PDF.js 禁用 eval、keepalive 按 UTF-8 字节判断", () => {
  const diffCss = fs.readFileSync(path.join(ROOT, "styles/30-chat/30-diff-edit.css"), "utf8");
  const inputCss = fs.readFileSync(path.join(ROOT, "styles/60-composer/40-input.css"), "utf8");
  const motionCss = fs.readFileSync(path.join(ROOT, "styles/90-motion-responsive.css"), "utf8");
  const extractJs = fs.readFileSync(path.join(ROOT, "src/13-files/30-extract.js"), "utf8");
  const configJs = fs.readFileSync(path.join(ROOT, "src/01-store/20-config.js"), "utf8");
  const themeBoot = fs.readFileSync(path.join(ROOT, "web/theme-boot.js"), "utf8");
  const appearance = fs.readFileSync(path.join(ROOT, "src/12-appearance.js"), "utf8");

  assert.doesNotMatch(diffCss, /color:\s*#fff\b/i);
  assert.doesNotMatch(inputCss, /color:\s*#fff\b/i);
  const inkOnBlock = motionCss.slice(motionCss.indexOf(':root[data-ink-motion="on"]'), motionCss.indexOf(':root[data-ink-motion="off"]'));
  assert.doesNotMatch(inkOnBlock, /!important/);
  const reduceBlock = motionCss.slice(motionCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const selector of [".history-state.running", ".viz-pending:after", ".stage-tab-live", ".send-btn.stop-btn::after", ".ink-cursor"]) {
    assert.ok(reduceBlock.includes(selector), `prefers-reduced-motion 应覆盖 ${selector}`);
  }
  assert.match(extractJs, /isEvalSupported:\s*false/);
  assert.match(configJs, /new Blob\(\[body\]\)\.size\s*<\s*60000/);
  assert.match(themeBoot, /settings\.accent\s*!==\s*"#9b5540"/);
  assert.match(appearance, /removeProperty\("--accent"\)/);
});
