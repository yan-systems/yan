// 文本转写（翻旧谈、撮要）里，回报也是 user 消息，说的却不是用户的话：照它各自的身份标，正文不丢。
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("翻旧谈把回报标成它自己的身份，正文照读", () => {
  const f = load(["TOOLS", "store"]);
  f.store.conversations = [
    {
      id: "old",
      title: "旧谈",
      createdAt: "2026-12-08T08:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
      messages: [
        { id: "u1", role: "user", content: "派活", timestamp: "2026-12-08T08:00:00.000Z" },
        {
          id: "u2",
          role: "user",
          content: "37 项检查通过",
          timestamp: "2026-12-08T09:00:00.000Z",
          relay: [{ step: "s1", title: "跑", ok: true }]
        },
        {
          id: "u3",
          role: "user",
          content: "到点了",
          timestamp: "2026-12-08T10:00:00.000Z",
          relay: [
            { step: "t1", title: "看 CI", ok: true, kind: "timer" },
            { step: "b1", title: "bg1", ok: true, kind: "bg" }
          ]
        }
      ]
    }
  ];
  const out = f.TOOLS.get("read_conversation").run({ title: "" }, { id: "old" }, { conversation: { id: "now" } });
  assert.match(out.content, /2\. 【帮手回报】37 项检查通过/);
  assert.match(out.content, /3\. 【候到点 · 后台回报】到点了/);
  assert.match(out.content, /1\. 【用户】派活/);
});

test("撮要转写里同一份身份名，普通消息照旧", () => {
  const f = load(["transcriptRoleName"]);
  assert.equal(f.transcriptRoleName({ role: "user", content: "问" }), "用户");
  assert.equal(f.transcriptRoleName({ role: "assistant", content: "答" }), "助手");
  assert.equal(f.transcriptRoleName({ role: "user", content: "报", relay: [{ step: "s", title: "活", ok: true }] }), "帮手回报");
  assert.equal(
    f.transcriptRoleName({ role: "user", content: "报", relay: [{ step: "s", title: "活", ok: true, kind: "bg" }] }),
    "后台回报"
  );
  assert.equal(
    f.transcriptRoleName({
      role: "user",
      content: "报",
      relay: [
        { step: "t", title: "候", ok: true, kind: "timer" },
        { step: "s", title: "活", ok: true }
      ]
    }),
    "候到点 · 帮手回报"
  );
});

const human = { id: "question", role: "user", content: "Original question", timestamp: "" };
const relay = { id: "report", role: "user", content: "Timer result", timestamp: "", relay: [{ step: "wake", kind: "timer" }] };

test("relay stays in API history without claiming the human question", async () => {
  const f = load(["isHumanQuestion", "historyForApi", "keptImageQuestion"]);
  const source = [human, relay];
  assert.equal(source.findLast(f.isHumanQuestion), human);
  assert.equal(f.isHumanQuestion({ ...human, relay: [] }), true);
  assert.equal(f.isHumanQuestion({ role: "assistant" }), false);

  const img = { id: "f", kind: "image", name: "a.png", size: 1 };
  assert.equal(
    f.keptImageQuestion(
      [
        { ...human, attachments: [img] },
        { ...relay, attachments: [img] }
      ],
      null
    ),
    human.id
  );
  const history = await f.historyForApi(source, human.id, 24000);
  assert.equal(history[0].content, human.content);
  assert.equal(history[1].role, "user");
  assert.match(history[1].content, /Timer result/);
});

test("a relay cannot turn a one-question thread into two questions for manual compaction", async () => {
  const f = load([
    "compactContext",
    "compactTranscript",
    "isHumanQuestion",
    "captureToast: messages => (toast = text => messages.push(text))"
  ]);
  const conversation = { id: "c", messages: [human, relay] };
  const messages = [];
  f.captureToast(messages);
  assert.equal(await f.compactContext(conversation, { profile: null }), false);
  assert.match(messages[0], /对话还短/);
  assert.equal(conversation.messages.filter(f.isHumanQuestion).length, 1);
  assert.match((await f.compactTranscript(conversation.messages)).join("\n"), /Timer result/);
});

// Identity of the human task is independent of the protocol turn that bounds
// automatic compaction. A single human can be followed by many background reports.
test("relay wake can compact its preceding history without forgetting the human task", async () => {
  const f = load([
    "streamReply",
    `setup: ({conversation, p, seen}) => {
      document.documentElement.dataset.inkMotion = "off";
      document.hidden = true;
      saveStoreSoon = saveStore = markDirty = renderSendButtons = renderHistory = renderConversation =
        renderClepsydra = refreshSteps = tickTrailClock = toast = renderQuota = spendTokens = accountUsage = notifyAnswerEnd = () => {};
      sidePanelOpen = () => false;
      mcpForTurn = refreshSkills = loadLedger = loadIntent = maybeAutoTitle = async () => {};
      maybeAutoCompact = () => {};
      ledgerNote = intentNote = systemPrompt = () => "";
      toolDefinitions = () => [];
      reserveTokens = () => () => {};
      replyDeliverables = async () => [];
      bridge = async () => ({ paths: {} });
      store = { settings: { groups: [], presets: [] }, profiles: [p], conversations: [conversation], drafts: {}, memory: { items: [] } };
      summarize = async () => { seen.summarized++; return "Earlier work summary"; };
      runRounds = async (target, history, run) => {
        seen.before = structuredClone(history);
        seen.taskBefore = run.overrides.currentTask();
        seen.compacted = await keepInWindow(p, history, run.signal, run.overrides, { overflow:true, target });
        seen.after = structuredClone(history);
        seen.taskAfter = run.overrides.currentTask();
        target.content = "Done";
      };
    }`
  ]);
  const attachment = { id: "doc", kind: "text", name: "task.txt", size: 4096, data: "x".repeat(4000) + "ATTACHMENT_END" };
  const original = { ...human, attachments: [attachment] };
  const earlier = { id: "earlier", role: "assistant", status: "complete", content: "Earlier progress", timestamp: "" };
  const oldRelay = { ...relay, id: "oldRelay", content: "First report" };
  const previous = { ...earlier, id: "previous", content: "More previous work" };
  const current = { ...relay, id: "newRelay", content: "Current report" };
  const assistant = { ...earlier, id: "a", status: "streaming", content: "" };
  const conversation = { id: "c", messages: [original, earlier, oldRelay, previous, current, assistant], threads: [], forks: [] };
  const p = { id: "p", name: "test", tools: false, contextWindow: 8192 };
  const seen = { summarized: 0 };
  f.setup({ conversation, p, seen });
  await f.streamReply(conversation, assistant, p);
  assert.equal(seen.taskBefore, original.content);
  assert.match(JSON.stringify(seen.before), /ATTACHMENT_END/, "human attachment remains fully available before compaction");
  assert.equal(seen.compacted, true, "automatic compaction must use the current relay input rather than old human question");
  assert.equal(seen.summarized, 1);
  assert.equal(conversation.messages.at(-3).role, "context", "summary is immediately before current relay");
  assert.equal(conversation.messages.at(-2), current);
  assert.match(JSON.stringify(seen.after), /Current report/);
  assert.doesNotMatch(JSON.stringify(seen.after), /First report|ATTACHMENT_END/);
  assert.equal(seen.taskAfter, original.content, "inner compaction still knows the human task after head compaction");
  assert.equal(conversation.messages[0].attachments[0].data, attachment.data, "archive and attachment data not deleted");
  assert.equal(assistant.status, "complete");
});

test("同一回报身份判据贯穿画法、导出、审查原话及任务选择", () => {
  const f = load(["isHumanQuestion", "humanTaskQuestion", "renderMessage", "conversationMarkdown", "userWords"]);
  const oldHuman = { ...human, relay: [] };
  const c = { title: "test", createdAt: "2026-12-22", messages: [oldHuman, relay] };
  assert.equal(f.isHumanQuestion(oldHuman), true);
  assert.match(f.renderMessage(oldHuman, null, true), /message user/);
  assert.match(f.renderMessage(relay, null, true), /message relay/);
  const exported = f.conversationMarkdown(c);
  assert.match(exported, /## 问\s+Original question/);
  assert.match(exported, /## 候到点/);
  assert.deepEqual(f.userWords(c), [{ text: "Original question", at: 0 }]);
  assert.equal(f.humanTaskQuestion([oldHuman, { role: "context", summary: "summary" }, relay]), oldHuman);
  assert.equal(f.humanTaskQuestion([oldHuman, { role: "context" }, relay]), undefined, "旧版主动清空边界不复活原任务");
});
