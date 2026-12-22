// A started stream can report usage and then fail with context_length; compression retries must still account that request.
import { connect, check, sleep, PAGE } from "./lib.mjs";
const { send, evalJs, waitFor, close } = await connect();
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await sleep(400);
  await evalJs(`localStorage.setItem("yan-chat-v1", JSON.stringify({
    version: 4, settings: { name: "测", theme: "light", inkMotion: "off", activeProfileId: "p1", autoTitle: false },
    profiles: [{ id: "p1", source: "custom", name: "假模型", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k", quota: "100k", contextWindow: 100000 }],
    conversations: [], library: [], drafts: {}
  })); true`);
  await send("Page.navigate", { url: PAGE });
  await evalJs(`document.querySelector("#welcomeInput").value = "PLAIN 第一问";
    document.querySelector("#welcomeInput").dispatchEvent(new Event("input"));
    document.querySelector("#welcome .send-trigger").click(); true`);
  await waitFor(`__yanState().conversations[0]?.messages.at(-1)?.status === "complete"`, 12000);
  await evalJs(`document.querySelector("#chatInput").value = "SSEOVERFLOWBILL";
    document.querySelector("#chatInput").dispatchEvent(new Event("input"));
    document.querySelector("#chatSend").click(); true`);
  await waitFor(
    `__yanState().conversations[0]?.messages.some(m => m.role === "user" && m.content === "SSEOVERFLOWBILL") && __yanState().conversations[0]?.messages.at(-1)?.role === "assistant" && __yanState().conversations[0]?.messages.at(-1)?.status !== "streaming"`,
    20000
  );
  const answer = await evalJs(`__yanState().conversations[0].messages.at(-1)`);
  check(
    "stream context overflow retries after compacting earlier turns",
    answer.status === "complete" && answer.content === "已续上。",
    JSON.stringify([answer.status, answer.content, answer.error])
  );
  check(
    "both opened model requests are accounted",
    answer.tokenCount === 133 && answer.usage?.total_tokens === 133,
    JSON.stringify([answer.tokenCount, answer.usage])
  );
} finally {
  close();
}
