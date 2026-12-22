// Re-review 12-22 (Claude): a player's free "Roll Save Again", and a forged save message.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("a player sees no 'Roll Save Again' once a result is on the card; the Hero Point button stays theirs; the GM keeps both", async () => {
    globalThis.fromUuidSync = (uuid) => ({ testUserPermission: (user) => uuid === "Actor.pc" && user.id === "p" });
    const { saveButtonRole } = await import("../scripts/chat-card-controls.js");
    const card = (degree) => ({ getFlag: () => ({ sourceActorUuid: "Actor.caster", saveStatistic: "reflex", targets: [{ id: "t", actorUuid: "Actor.pc", degree }] }) });
    const button = (action) => ({ dataset: { saveAction: action, targetId: "t", saveStage: "primary" } });
    const player = { id: "p", isGM: false };
    assert.equal(saveButtonRole(button("roll-save"), card(null), player), "target");
    assert.equal(saveButtonRole(button("roll-save"), card("failure"), player), "hidden");
    assert.equal(saveButtonRole(button("hero-reroll"), card("failure"), player), "target");
    assert.equal(saveButtonRole(button("roll-save"), card("failure"), { id: "gm", isGM: true }), "gm");
    delete globalThis.fromUuidSync;
});

test("the coordinator refuses a player's second roll without a Hero Point, and a save message from someone who can't roll it", () => {
    const source = fs.readFileSync(new URL("../scripts/basic-save-runtime.js", import.meta.url), "utf8");
    assert.match(source, /if \(!user\.isGM && !payload\.heroPoint && saveRecord\.degree != null\)/);
    assert.match(source, /Ignored a save posted by someone who can't roll it/);
});
