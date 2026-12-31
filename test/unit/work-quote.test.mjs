import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("工作区按选区起点计行，不用选中文字在文件里反查", () => {
  const { workQuoteLines } = load(["workQuoteLines"]);
  const text = "同文\n🙂\n同文\n末行";
  assert.equal(workQuoteLines(text, 0, "同文\n"), "#L1");
  assert.equal(workQuoteLines(text, 6, "同文"), "#L3");
  assert.equal(workQuoteLines(text, 3, text.slice(3)), "#L2-L4");
});

test("两条显示相同的终端引文：换了目录，存稿和备寄都不能当成上一条", () => {
  const { draftSignature, composerRest, quotedText } = load(["draftSignature", "composerRest", "quotedText"]);
  const a = { text: "终端　「出错」", model: "终端 · /a\n出错" },
    b = { ...a, model: "终端 · /b\n出错" };
  assert.notEqual(draftSignature("", [], a), draftSignature("", [], b));
  const rest = composerRest({ text: "", attachments: [], quote: b }, { content: "", attachments: [], quote: a });
  assert.equal(quotedText({ content: "哪里？", quote: rest.quote }), "> 终端 · /b\n> 出错\n\n哪里？");
  assert.equal(composerRest(rest, { content: "", attachments: [], quote: { ...b } }).quote, null);
});
