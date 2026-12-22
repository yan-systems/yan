import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

test("图片原件留存，模型只收适配后的字节", async () => {
  const f = load([
    "ingestFile: file => ingestFile(file, attachmentPlacement())",
    "messageForApi",
    `setup: (adapt, put, get) => {
      sendableImage = adapt; putAttachment = put; attachmentBody = get;
      readFile = async file => "data:image/jpeg;base64," + Buffer.from(await file.arrayBuffer()).toString("base64");
    }`
  ]);
  const original = new File(["original"], "图片.bmp", { type: "image/bmp" }),
    adapted = new File(["adapted"], "图片.jpg", { type: "image/jpeg" });
  let stored;
  f.setup(
    async () => adapted,
    async (record, body) => {
      stored = { record, body };
    },
    async () => stored.body
  );
  const metadata = await f.ingestFile(original);
  assert.equal(metadata.name, original.name);
  assert.equal(metadata.size, original.size);
  assert.equal(metadata.modelImage, true);
  assert.equal(stored.body, original);
  assert.equal(await stored.body.text(), "original");
  const entry = await f.messageForApi({ role: "user", content: "看图", attachments: [metadata] }, true, 4000, true);
  const image = entry.content.find(part => part.type === "image_url");
  assert.equal(image.image_url.url, "data:image/jpeg;base64,YWRhcHRlZA==");
});

test("attachment operation belongs to the original store identity even after returning to the same path", async () => {
  const f = load([
    "attachmentPlacement",
    "attachmentPlacementCurrent",
    "ingestFile",
    "placeAttachment",
    "switchRoot: root => { bootstrap.store = { root }; }",
    "setup: (read, write) => { readFile = read; putAttachment = write; currentId = null; }"
  ]);
  f.switchRoot("A");
  const target = f.attachmentPlacement();
  let release,
    reads = 0,
    writes = 0;
  const gate = new Promise(resolve => {
    release = resolve;
  });
  f.setup(
    async () => {
      reads++;
      await gate;
      return "old bytes";
    },
    async () => {
      writes++;
    }
  );
  const pending = f.ingestFile(new File(["old bytes"], "old.txt", { type: "text/plain" }), target);
  assert.equal(reads, 1);
  f.switchRoot("B");
  f.switchRoot("A");
  assert.equal(f.attachmentPlacementCurrent(target), false);
  release();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(writes, 0);
  assert.equal(f.placeAttachment(target, { id: "old", size: 9 }), false);
});
