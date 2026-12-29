// 中文/日韩语境里的 * / ** / *** 左右翼判定：贴着全角或半角标点而不留空格时也该正常加粗、斜体，
// 既覆盖 docx 抽出来的 Markdown，也覆盖对话里手写或模型输出的正文；_ 仍照 CommonMark 严格判定。
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const { Marked, Tokenizer } = createRequire(import.meta.url)("../../vendor/marked.umd.js");
const instance = new Marked();
instance.Tokenizer = Tokenizer;
globalThis.marked = instance;
const f = load(["setupMarkdown", "setup: value => { window.marked = value; }"]);
f.setup(instance);
f.setupMarkdown();

const parse = text => instance.parse(text).trim();

test("中文标点紧贴汉字时正确加粗与斜体", () => {
  assert.equal(parse("**【转换结果分析】**由逻辑转换仪"), "<p><strong>【转换结果分析】</strong>由逻辑转换仪</p>");
  assert.equal(
    parse("**（2）由真值表导出最简逻辑表达式：**在逻辑转换仪"),
    "<p><strong>（2）由真值表导出最简逻辑表达式：</strong>在逻辑转换仪</p>"
  );
  assert.equal(parse("**【化简验证分析】**逻辑转换仪"), "<p><strong>【化简验证分析】</strong>逻辑转换仪</p>");
  assert.equal(parse("见**【转换结果分析】**由"), "<p>见<strong>【转换结果分析】</strong>由</p>");
  assert.equal(parse("控糖**58%**由"), "<p>控糖<strong>58%</strong>由</p>");
  assert.equal(parse("函数**f(x)**是"), "<p>函数<strong>f(x)</strong>是</p>");
  assert.equal(parse("**x:**在"), "<p><strong>x:</strong>在</p>");
  assert.equal(parse("**“引用”**之后"), "<p><strong>“引用”</strong>之后</p>");
  assert.equal(parse("*（注）*这里"), "<p><em>（注）</em>这里</p>");
  assert.equal(parse("🔥**【热】**火"), "<p>🔥<strong>【热】</strong>火</p>");
});

test("连续多处带中文标点的加粗不会反转配对", () => {
  assert.equal(
    parse("**【a】**、**【b】**和**【c】**后"),
    "<p><strong>【a】</strong>、<strong>【b】</strong>和<strong>【c】</strong>后</p>"
  );
});

test("嵌套、多重星号、普通算式与下划线保持 CommonMark 语义", () => {
  assert.equal(parse("***a***"), "<p><em><strong>a</strong></em></p>");
  assert.equal(parse("***a** b*"), "<p><em><strong>a</strong> b</em></p>");
  assert.equal(parse("**a*b*c**"), "<p><strong>a<em>b</em>c</strong></p>");
  assert.equal(parse("*a **b** c*"), "<p><em>a <strong>b</strong> c</em></p>");
  assert.equal(parse("**a *b* c**后"), "<p><strong>a <em>b</em> c</strong>后</p>");
  assert.equal(parse("****a****"), "<p><strong><strong>a</strong></strong></p>");
  assert.equal(parse("**a**b**"), "<p><strong>a</strong>b**</p>");
  assert.equal(parse("*a***b*"), "<p><em>a</em>*<em>b</em></p>");
  assert.equal(parse("**a**和**b**"), "<p><strong>a</strong>和<strong>b</strong></p>");
  assert.equal(parse("2 * 3 * 4"), "<p>2 * 3 * 4</p>");
  assert.equal(parse("** foo **"), "<p>** foo **</p>");
  assert.equal(parse('a**"b"**c'), "<p>a**&quot;b&quot;**c</p>");
  assert.equal(parse("foo_bar_baz"), "<p>foo_bar_baz</p>");
  assert.equal(parse("**a\\*b**由"), "<p><strong>a*b</strong>由</p>");
  assert.equal(parse("**【`a*b`】**由"), "<p><strong>【<code>a*b</code>】</strong>由</p>");
  assert.equal(parse("**[链接](https://a.example/x*y)**由"), '<p><strong><a href="https://a.example/x*y">链接</a></strong>由</p>');
});

test("放宽只及 CJK 语境，ASCII 的 CommonMark 强调规则照旧", () => {
  // 原版 marked 拆出半个强调符重试时不让它另起开符，也不用被放宽出来的开/闭去算「三的倍数」消歧
  assert.equal(parse("a**(b)**"), "<p>a**(b)**</p>");
  assert.equal(parse("**.*"), "<p>**.*</p>");
  assert.equal(parse("**)*"), "<p>**)*</p>");
  assert.equal(parse("**(*"), "<p>**(*</p>");
  assert.equal(parse('**"*'), "<p>**&quot;*</p>");
  assert.equal(parse("~*.*"), "<p>~<em>.</em></p>");
});
