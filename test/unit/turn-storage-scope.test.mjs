import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

// A fresh conversation has not been inserted into the store yet. Membership guards by
// themselves cannot distinguish a stale preflight after another storage root was adopted.
for (const phase of ["work", "claim"])
  test(`reject a fresh turn if storage changes while awaiting ${phase}`, async () => {
    const gate = Promise.withResolvers(),
      entered = Promise.withResolvers();
    let claims = 0;
    const f = load([
      "prepareTurn",
      "changeScope: () => { bootstrap.store = {root: '/new-root'}; }",
      `setup: (phase, entered, gate, countClaim) => {
        bootstrap.store = {root: '/old-root'};
        ensureWorkReady = async () => {
          if (phase === 'work') { entered(); await gate; }
          return true;
        };
        claimTurn = async () => {
          countClaim();
          if (phase === 'claim') { entered(); await gate; }
          return true;
        };
        conversationRunning = () => false;
      }`
    ]);
    f.setup(phase, entered.resolve, gate.promise, () => claims++);
    const pending = f.prepareTurn({ id: "fresh" }, { fresh: true });
    await entered.promise;
    f.changeScope();
    gate.resolve();
    assert.equal(await pending, false);
    assert.equal(claims, phase === "work" ? 0 : 1);
  });
