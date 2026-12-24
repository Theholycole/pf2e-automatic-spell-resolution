import test from "node:test";
import assert from "node:assert/strict";
import { ritualHandoff, ritualMode } from "../scripts/ritual-handoff.js";
import { isGmOnly, privacy } from "../scripts/cast-privacy.js";
import { applyDamageKeepingHidden } from "../scripts/native-damage-receipt.js";
import { ritualStatistic } from "../scripts/ritual-statistic.js";

const plan = kind => ({ resolution: { kind: kind.replace("instant-", ""), note: kind === "spell-note" ? { duration: { value: 1, unit: "days" } } : null } }), item = { name: "Rite", uuid: "I", actor: { uuid: "A" }, system: { ritual: { primary: {} } } };
const setup = (kind, { lead = true, wrote = false, result = { status: "applied", castInstanceId: "x" } } = {}) => {
    const calls = []; return { calls, api: ritualHandoff({ compile: async () => plan(kind), isLeadGM: () => typeof lead === "function" ? lead() : lead, leadGM: () => "gm", execute: async (_item, options) => { calls.push(options); if (wrote) options.onWrite(); return typeof result === "function" ? result() : result; } }) };
};

test("which rituals are applied, kept as a note, or left alone", async () => {
    assert.deepEqual(["ritual-degrees", "ritual-outcome", "spell-note", "instant-spell-note", "effect-note", "unsupported"].map(kind => ritualMode(plan(kind))), ["result", "result", "note", null, null, null]);
    assert.equal((await setup("spell-note").api.read({ ...item, system: {} })).mode, null);
    assert.equal((await setup("ritual-degrees").api.read(item)).mode, "result");
});
test("a result arrives with its casters, skill, rank and DC, so nothing is asked twice", async () => {
    const { api, calls } = setup("ritual-degrees");
    const done = await api.resolve(item, { degree: "failure", castRank: 4, casters: ["B", "C", "B"], primarySkill: "religion", saveDC: 21, castingDC: 28, targets: [{ actor: "T" }], secret: true });
    assert.deepEqual([done.status, done.mode, done.degree], ["applied", "result", "failure"]);
    const { degree, castRank, secondaryCasters, primarySkill, saveDC, dc, castingDC, gmOnly, sourceActor } = calls[0];
    assert.deepEqual({ degree, castRank, secondaryCasters, primarySkill, saveDC, dc, castingDC, gmOnly, actor: sourceActor.uuid }, { degree: "failure", castRank: 4, secondaryCasters: ["B", "C"], primarySkill: "religion", saveDC: 21, dc: 21, castingDC: 28, gmOnly: true, actor: "A" });
    assert.deepEqual([calls[0].targets, calls[0].handoff], [[{ actor: "T" }], true]);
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
test("a stop after something changed is reported as partial, and before that as a refusal", async () => {
    const fail = () => { throw new Error("no save"); };
    await assert.rejects(setup("ritual-degrees", { result: fail }).api.resolve(item, { degree: "failure" }), /no save/);
    const partial = await setup("ritual-degrees", { result: fail, wrote: true }).api.resolve(item, { degree: "failure" }); assert.deepEqual([partial.status, partial.reason], ["partial", "no save"]);
    assert.equal((await setup("ritual-degrees", { result: { status: "cancelled" }, wrote: true }).api.resolve(item, { degree: "failure" })).status, "partial");
    assert.equal((await setup("ritual-degrees", { result: { status: "cancelled" } }).api.resolve(item, { degree: "failure" })).status, "cancelled");
});
test("a lead change while the ritual is read stops it before anything runs", async () => {
    let asked = 0; const { api, calls } = setup("ritual-degrees", { lead: () => ++asked === 1 });
    await assert.rejects(api.resolve(item, { degree: "success" }), /lead GM/); assert.equal(calls.length, 0);
});
test("a secret ritual's cards and rolls go to the GMs, and only its own Effects stay private", () => {
    const before = globalThis.game; globalThis.game = { users: [{ id: "gm", isGM: true }, { id: "p", isGM: false }] };
    try { assert.deepEqual(privacy(true), { card: { whisper: ["gm"] }, roll: { rollMode: "gmroll", messageMode: "gm" } }); assert.deepEqual(privacy(undefined), { card: {}, roll: {} }); } finally { globalThis.game = before; }
    const effect = flag => ({ flags: { "pf2e-automatic-resolution": { ritualDegrees: flag } } }); assert.deepEqual([isGmOnly(effect({ castId: "c", gmOnly: true })), isGmOnly(effect({ castId: "c" })), isGmOnly({})], [true, false, false]);
});
test("an untrained Lore is rebuilt from its slug, and only a Lore", () => {
    const before = globalThis.game; class Statistic { constructor(_actor, data) { Object.assign(this, data); } }
    globalThis.game = { i18n: { localize: text => text }, pf2e: { Modifier: class { constructor(data) { Object.assign(this, data); } } } };
    const tea = new Statistic(null, { slug: "tea-lore" }), society = new Statistic(null, { slug: "society" }), actor = { system: { abilities: { int: { mod: 3 } } }, getStatistic: slug => ({ society, "tea-lore": tea })[slug] ?? null };
    try { assert.equal(ritualStatistic(actor, "tea-lore"), tea); const cooking = ritualStatistic(actor, "cooking-lore"); assert.deepEqual([cooking.slug, cooking.label, cooking.modifiers[0].modifier], ["cooking-lore", "Cooking Lore", 3]); assert.equal(ritualStatistic(actor, "warfare"), null); assert.equal(ritualStatistic(null, "tea-lore"), null); }
    finally { globalThis.game = before; }
});
test("damage to a character with no token on the scene names it by its prototype token", async () => {
    const got = [], actor = active => ({ getActiveTokens: () => active, getTokenDocument: async () => "prototype", applyDamage: async options => { got.push(options.token); } });
    await applyDamageKeepingHidden(actor([]), { damage: 1 }); await applyDamageKeepingHidden(actor(["placed"]), { damage: 1 }); await applyDamageKeepingHidden(actor(["placed"]), { damage: 1, token: "given" });
    await applyDamageKeepingHidden(actor(["twin 1", "twin 2"]), { damage: 1 }); await applyDamageKeepingHidden({ ...actor(["twin 1", "twin 2"]), token: "own" }, { damage: 1 });
    assert.deepEqual(got, ["prototype", "placed", "given", "prototype", "own"]);
});
