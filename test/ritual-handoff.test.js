import test from "node:test";
import assert from "node:assert/strict";
import { ritualHandoff, ritualMode } from "../scripts/ritual-handoff.js";

const plan = kind => ({ resolution: { kind: kind.replace("instant-", ""), note: kind === "spell-note" ? { duration: { value: 1, unit: "days" } } : null } }), item = { name: "Rite", uuid: "I", actor: { uuid: "A" }, system: { ritual: { primary: {} } } };
const setup = (kind, { lead = true, result = { status: "applied", castInstanceId: "x" } } = {}) => {
    const calls = []; return { calls, api: ritualHandoff({ compile: async () => plan(kind), isLeadGM: () => lead, execute: async (_item, options) => { calls.push(options); return typeof result === "function" ? result() : result; } }) };
};

test("which rituals are applied, kept as a note, or left alone", async () => {
    assert.deepEqual(["ritual-degrees", "ritual-outcome", "spell-note", "instant-spell-note", "effect-note", "unsupported"].map(kind => ritualMode(plan(kind))), ["result", "result", "note", null, null, null]);
    assert.equal((await setup("spell-note").api.read({ ...item, system: {} })).mode, null);
    assert.equal((await setup("ritual-degrees").api.read(item)).mode, "result");
});
test("a result arrives with its casters, skill, rank and DC, so nothing is asked twice", async () => {
    const { api, calls } = setup("ritual-degrees");
    const done = await api.resolve(item, { degree: "failure", castRank: 4, casters: ["B", "C", "B"], primarySkill: "religion", saveDC: 21, secret: true });
    assert.deepEqual([done.status, done.mode, done.degree], ["applied", "result", "failure"]);
    const { degree, castRank, secondaryCasters, primarySkill, saveDC, dc, gmOnly, sourceActor } = calls[0];
    assert.deepEqual({ degree, castRank, secondaryCasters, primarySkill, saveDC, dc, gmOnly, actor: sourceActor.uuid }, { degree: "failure", castRank: 4, secondaryCasters: ["B", "C"], primarySkill: "religion", saveDC: 21, dc: 21, gmOnly: true, actor: "A" });
    await api.resolve(item, { degree: "success" }); assert.equal("saveDC" in calls[1], false); assert.deepEqual(calls[1].secondaryCasters, []);
});
test("refusals: another GM, no result, nothing to apply, a note for a failure", async () => {
    const options = { degree: "success" };
    await assert.rejects(setup("ritual-degrees", { lead: false }).api.resolve(item, options), /lead GM/);
    await assert.rejects(setup("ritual-degrees").api.resolve(item, {}), /no result/);
    await assert.rejects(setup("unsupported").api.resolve(item, options), /nothing to apply/);
    await assert.rejects(setup("spell-note").api.resolve(item, { degree: "failure" }), /for a success/);
    await assert.rejects(setup("ritual-degrees").api.resolve({ ...item, actor: null }, options), /who led/);
});
test("one casting is applied once at a time, and a cancelled one can be tried again", async () => {
    let finish; const { api } = setup("ritual-outcome", { result: () => new Promise(resolve => { finish = resolve; }) });
    const first = api.resolve(item, { degree: "success", key: "k" }); await assert.rejects(api.resolve(item, { degree: "success", key: "k" }), /already being applied/);
    await new Promise(resolve => setTimeout(resolve)); finish({ status: "cancelled" }); assert.equal((await first).status, "cancelled");
    const again = api.resolve(item, { degree: "success", key: "k" }); await new Promise(resolve => setTimeout(resolve)); finish({ status: "applied" }); assert.equal((await again).status, "applied");
});
