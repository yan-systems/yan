// Upstream finish_reason is terminal even if a relay keeps the connection alive forever.
import { connect, check, sleep, PAGE } from "./lib.mjs";

const { send, evalJs, waitFor, close } = await connect();
try {
  await send("Page.navigate", { url: PAGE + "preview.html" });
  await sleep(400);
  await evalJs(`localStorage.setItem("yan-chat-v1", JSON.stringify({
    version: 4, settings: { name: "测", theme: "light", inkMotion: "off", activeProfileId: "p1", autoTitle: false },
    profiles: [{ id: "p1", source: "custom", name: "假模型", model: "fake", baseUrl: "http://127.0.0.1:8798/v1", apiKey: "k", quota: "100k" }],
    conversations: [], library: [], drafts: {}
  })); true`);
  await send("Page.navigate", { url: PAGE });
  await evalJs(`document.querySelector("#welcomeInput").value = "FINISHHEARTBEAT";
    document.querySelector("#welcomeInput").dispatchEvent(new Event("input"));
    document.querySelector("#welcome .send-trigger").click(); true`);
  await waitFor(`__yanState().conversations[0]?.messages.at(-1)?.content === "答复已完成。"`, 8000);
  const finished = await waitFor(`__yanState().conversations[0]?.messages.at(-1)?.status === "complete"`, 8500).then(
    () => true,
    () => false
  );
  const answer = await evalJs(`__yanState().conversations[0].messages.at(-1)`);
  check(
    "finish_reason plus ongoing heartbeats settles within the grace deadline",
    finished,
    JSON.stringify([answer.status, answer.content])
  );
  check(
    "delayed usage is accounted before terminal grace expires",
    answer.tokenCount === 77 && answer.tokenEstimated !== true,
    JSON.stringify(answer.usage)
  );
} finally {
  close();
}
