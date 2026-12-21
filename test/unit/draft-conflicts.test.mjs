import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
const f = load(["mergeConfig3", "tailKey", "tailKeyOf"]);
const draft = (text, at = 1, attachments = [], quote = null) => ({ text, attachments, quote, updatedAt: at });
const meta = drafts => ({ version: 5, settings: {}, profiles: [], memory: { items: [] }, drafts });
const merge = (base, mine, theirs) => f.mergeConfig3(meta(base), meta(mine), meta(theirs)).drafts;

test("independent edits on one shared draft keep both sides and the original attachment and quote", () => {
  const base = draft("before");
  const local = draft("typed here", 2, [{ id: "local-file", name: "local.txt" }], { text: "quote", messageId: "u" });
  const remote = draft("typed there", 2, [{ id: "remote-file", name: "remote.txt" }]);
  const got = merge({ a: base }, { a: local }, { a: remote });
  assert.deepEqual(got.a, remote);
  assert.deepEqual(got[f.tailKey("a")], local);
});

test("same content with different timestamps, only one side edited, and normal deletion remain shared", () => {
  const base = draft("before"),
    changed = draft("after", 2);
  assert.deepEqual(Object.keys(merge({ a: base }, { a: changed }, { a: draft("after", 3) })), ["a"]);
  assert.deepEqual(merge({ a: base }, { a: changed }, { a: base }), { a: changed });
  assert.deepEqual(merge({ a: base }, { a: base }, { a: changed }), { a: changed });
  assert.deepEqual(merge({ a: base }, {}, { a: base }), {});
});

test("existing private draft is not overwritten when another ordinary conflict arrives", () => {
  const mine = draft("mine", 2),
    theirs = draft("theirs", 3),
    retained = draft("retained", 4),
    own = f.tailKey("a");
  const got = merge({ a: draft("before"), [own]: retained }, { a: mine, [own]: retained }, { a: theirs, [own]: retained });
  assert.deepEqual(got.a, theirs);
  assert.deepEqual(got[own], retained);
  const extra = Object.keys(got).find(key => key !== own && f.tailKeyOf(key) === "a");
  assert.ok(extra);
  assert.ok(extra.startsWith("tail:conflict-"));
  assert.deepEqual(got[extra], mine);
});

test("identical retained conflict is not duplicated across repeated merge attempts", () => {
  const mine = draft("mine", 2),
    theirs = draft("theirs", 3),
    own = f.tailKey("a");
  const got = merge({ a: draft("before"), [own]: mine }, { a: mine, [own]: mine }, { a: theirs, [own]: mine });
  assert.equal(Object.keys(got).length, 2);
  assert.deepEqual(got[own], mine);
});

test("another tab's same-content private draft is not mistaken for this tab's own recoverable copy", () => {
  const mine = draft("mine", 2),
    theirs = draft("theirs", 3),
    foreign = "tail:foreign:a";
  const got = merge({ a: draft("before"), [foreign]: mine }, { a: mine, [foreign]: mine }, { a: theirs, [foreign]: mine });
  assert.deepEqual(got[f.tailKey("a")], mine);
  assert.deepEqual(got[foreign], mine);
});

test("unbased config merging keeps the different local draft as a private copy", () => {
  const f = load(["mergeConfig", "store", "tailKey"]);
  f.store.drafts = { a: draft("local unknown base"), same: draft("same"), local: draft("local only") };
  f.mergeConfig(meta({ a: draft("disk independent"), same: draft("same", 2), remote: draft("disk only") }));
  assert.equal(f.store.drafts.a.text, "disk independent");
  assert.equal(f.store.drafts[f.tailKey("a")].text, "local unknown base");
  assert.equal(f.store.drafts.same.text, "same");
  assert.equal(f.store.drafts[f.tailKey("same")], undefined);
  assert.equal(f.store.drafts.local.text, "local only");
  assert.equal(f.store.drafts.remote.text, "disk only");
});

test("side-note logical keys use exactly the same conflict and unbased merge as main drafts", () => {
  const key = "thread:c:t",
    unrelated = "thread:c:other",
    base = draft("base"),
    mine = draft("mine"),
    theirs = draft("theirs");
  const got = merge({ [key]: base }, { [key]: mine, [unrelated]: draft("other") }, { [key]: theirs });
  assert.deepEqual(got[key], theirs);
  assert.deepEqual(got[f.tailKey(key)], mine);
  assert.equal(f.tailKeyOf(f.tailKey(key)), key);
  assert.equal(got[unrelated].text, "other");
  const g = load(["mergeConfig", "store", "tailKey"]);
  g.store.drafts = { [key]: mine };
  g.mergeConfig(meta({ [key]: theirs }));
  assert.deepEqual(g.store.drafts[key], theirs);
  assert.deepEqual(g.store.drafts[g.tailKey(key)], mine);
});
