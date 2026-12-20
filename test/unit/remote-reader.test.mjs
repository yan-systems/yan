import test from "node:test";
import assert from "node:assert/strict";
import { applyFrame } from "../../relay/reader/frame.mjs";
import { patch, project } from "../../server/remote/view.js";

const article = (...nodes) => ["messages", ["assistant", ["assistant-block", ["markdown", ...nodes]]]];
const view = tree => ({ tree, theme: "dark", width: 860 });
const full = value => patch(1, 0, "", JSON.stringify(value));

test("看台：按原串还原表情、转义和只改结构的流式更新", () => {
  let frame;
  for (const [i, word] of ["🌊", "🌞", '🌞\n"<b>"', '🌞\n"<b>"'].entries()) {
    const data = view(article([i === 3 ? "h3" : "p", word]));
    const text = JSON.stringify(data, null, 1);
    frame = applyFrame(frame, patch(i + 1, i, frame?.text ?? "", text));
    assert.deepEqual(frame.view, data);
    assert.equal(frame.text, text);
  }
  const delta = patch(5, 4, frame.text, frame.text);
  for (const change of [{ base: 0 }, { n: 4 }, { start: -1 }, { remove: 1 }, { start: 1.5 }, { insert: [] }]) {
    assert.throws(() => applyFrame(frame, { ...delta, ...change }));
  }
});

test("看台：原页裁剪兼容，超限段、畸形树和非正文标签不能落地", () => {
  const huge = ["p", "河".repeat(100000)];
  for (const [tree, cut] of [
    [article(huge), "block"],
    [article(huge, ["p", "新段"]), "head"]
  ]) {
    const { text } = project(view(tree), true);
    const frame = applyFrame(null, patch(1, 0, "", text));
    assert.equal(frame.view.cut, cut);
    assert.equal(frame.view.tree.length === 1, cut === "block");
  }
  let nest = "深";
  for (let i = 0; i < 40; i++) nest = ["em", nest];
  const good = view(article(["p", "可读"]));
  for (const bad of [
    ...[
      article(["script", "alert(1)"]),
      article(["img"]),
      article(["br", "字"]),
      ["messages", ["user", ["markdown"]]],
      article(["p", { id: 1 }]),
      article(nest),
      article(...Array(8192).fill("字")),
      article(huge)
    ].map(view),
    { ...good, width: 8193 },
    { ...good, theme: "red" },
    { ...good, cut: "block" },
    { ...view(["messages"]), cut: "head" }
  ])
    assert.throws(() => applyFrame(null, full(bad)));
});
