import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("只凭点名的技能不参加文档匹配，点名后才能翻参考", async () => {
  const f = load([
    "availableDocuments",
    "TOOLS",
    `setup: () => {
      archiveEntries = [];
      skillSet = { home: "E:/skills", skills: [{ name: "manual", dir: "E:/skills/manual", manual: true,
        files: [{ path: "SKILL.md" }, { path: "references/help.md" }] }] };
      bridge = async () => ({ text: "参考" });
    }`
  ]);
  f.setup();
  const conversation = { messages: [] };
  assert.deepEqual(f.availableDocuments(conversation), []);
  assert.equal((await f.TOOLS.get("read_document").run({}, { name: "manual" }, { conversation })).ok, false);
  conversation.messages.push({ role: "user", attachments: [{ id: "a", name: "manual.md", kind: "text", skill: "manual" }] });
  assert.equal(f.availableDocuments(conversation).filter(doc => doc.kind === "skill").length, 2);
  assert.equal((await f.TOOLS.get("read_document").run({}, { name: "manual/references/help.md" }, { conversation })).ok, true);
  conversation.messages.push({ role: "user", content: "另一问" });
  assert.equal(f.availableDocuments(conversation).filter(doc => doc.kind === "skill").length, 0);
  const note = { name: "user_note", status: "running", attachments: [{ id: "b", name: "manual.md", kind: "text", skill: "manual" }] };
  conversation.messages.push({ role: "assistant", steps: [note] });
  assert.equal(f.availableDocuments(conversation).filter(doc => doc.kind === "skill").length, 0);
  note.status = "done";
  assert.equal(f.availableDocuments(conversation).filter(doc => doc.kind === "skill").length, 2);
  assert.ok(f.availableDocuments(conversation).some(doc => doc.id === "b"));
});

test("回报另起的下一答仍算这一问：只凭点名技能的说明与参考不因 relay 消息消失", () => {
  const f = load([
    "availableDocuments",
    `setup: () => {
      archiveEntries = [];
      skillSet = { home: "E:/skills", skills: [{ name: "manual", dir: "E:/skills/manual", manual: true,
        files: [{ path: "SKILL.md" }, { path: "references/help.md" }] }] };
    }`
  ]);
  f.setup();
  const conversation = {
    messages: [
      { role: "user", content: "照技能做", attachments: [{ id: "a", name: "manual.md", kind: "text", skill: "manual" }] },
      { role: "assistant", content: "帮手已派出" },
      // 后台指令结束 / 帮手回报另起一答：role 是 user，但不是用户说的话
      { role: "user", content: "后台指令结束", relay: [{ step: "s1", title: "bg1", ok: true, kind: "bg" }] }
    ]
  };
  assert.equal(f.availableDocuments(conversation).filter(doc => doc.kind === "skill").length, 2, "回报消息不算新的这一问");
  conversation.messages.push({ role: "user", content: "另一问" });
  assert.equal(f.availableDocuments(conversation).filter(doc => doc.kind === "skill").length, 0, "用户真说了新的一问，点名照旧过去");
});
