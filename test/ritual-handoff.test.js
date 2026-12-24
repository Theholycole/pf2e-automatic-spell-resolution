import test from "node:test";
import assert from "node:assert/strict";
import { ritualHandoff, ritualMode } from "../scripts/ritual-handoff.js";
import { openCastScope, withPrivacy } from "../scripts/cast-scope.js";
import { applyDamageKeepingHidden } from "../scripts/native-damage-receipt.js";
import { ritualStatistic } from "../scripts/ritual-statistic.js";

const plan = kind => ({ resolution: { kind: kind.replace("instant-", ""), note: kind === "spell-note" ? { duration: { value: 1, unit: "days" } } : null } }), item = { name: "Rite", uuid: "I", actor: { uuid: "A" }, system: { ritual: { primary: {} } } };
const setup = (kind, { lead = true, wrote = false, result = { status: "applied", castInstanceId: "x" } } = {}) => {
    const calls = [], scopes = []; return { calls, scopes, api: ritualHandoff({ compile: async () => plan(kind), isLeadGM: () => lead, leadGM: () => "gm", openScope: options => { scopes.push(options); return { wrote, close() { options.closed = true; } }; }, execute: async (_item, options) => { calls.push(options); return typeof result === "function" ? result() : result; } }) };
};

test("which rituals are applied, kept as a note, or left alone", async () => {
    assert.deepEqual(["ritual-degrees", "ritual-outcome", "spell-note", "instant-spell-note", "effect-note", "unsupported"].map(kind => ritualMode(plan(kind))), ["result", "result", "note", null, null, null]);
    assert.equal((await setup("spell-note").api.read({ ...item, system: {} })).mode, null);
    assert.equal((await setup("ritual-degrees").api.read(item)).mode, "result");
});
test("a result arrives with its casters, skill, rank and DC, so nothing is asked twice", async () => {
    const { api, calls, scopes } = setup("ritual-degrees");
    const done = await api.resolve(item, { degree: "failure", castRank: 4, casters: ["B", "C", "B"], primarySkill: "religion", saveDC: 21, castingDC: 28, targets: [{ actor: "T" }], secret: true });
    assert.deepEqual([done.status, done.mode, done.degree], ["applied", "result", "failure"]);
    const { degree, castRank, secondaryCasters, primarySkill, saveDC, dc, castingDC, gmOnly, sourceActor } = calls[0];
    assert.deepEqual({ degree, castRank, secondaryCasters, primarySkill, saveDC, dc, castingDC, gmOnly, actor: sourceActor.uuid }, { degree: "failure", castRank: 4, secondaryCasters: ["B", "C"], primarySkill: "religion", saveDC: 21, dc: 21, castingDC: 28, gmOnly: true, actor: "A" });
    assert.deepEqual([scopes[0].secret, scopes[0].actors.slice(1), scopes[0].closed], [true, ["B", "C", "B", "T"], true]);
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
test("the scope sees this cast's changes and keeps its messages with the GMs, and nobody else's", async () => {
    const hooks = new Map(), before = [globalThis.Hooks, globalThis.game]; let serial = 0;
    globalThis.Hooks = { on: (name, work) => { hooks.set(++serial, [name, work]); return serial; }, off: (_name, id) => hooks.delete(id) };
    globalThis.game = { users: [{ id: "gm", isGM: true }, { id: "p", isGM: false }] };
    const fire = (name, document) => { document.updateSource = change => Object.assign(document, change); for (const [on, work] of [...hooks.values()]) if (on === name) work(document); return document; };
    try {
        const scope = openCastScope({ actors: [{ id: "a" }, "Scene.s.Token.t.Actor.b"], secret: true });
        fire("preCreateItem", { type: "effect", actor: { id: "z" } }); fire("preUpdateActor", { id: "z" }); assert.equal(scope.wrote, false);
        assert.deepEqual(fire("preCreateChatMessage", { speaker: { actor: "a" }, content: "<p>card</p>" }).whisper, ["gm"]); assert.equal(scope.wrote, false);
        assert.equal(fire("preCreateChatMessage", { speaker: { actor: "z" }, rolls: [1] }).whisper, undefined); assert.equal(fire("preCreateChatMessage", { speaker: { actor: "a" }, content: "hello" }).whisper, undefined);
        assert.deepEqual(fire("preCreateChatMessage", { speaker: { actor: "b" }, rolls: [1] }).whisper, ["gm"]); assert.equal(scope.wrote, true);
        assert.equal(fire("preCreateItem", { type: "effect", actor: { id: "b" }, flags: { "pf2e-automatic-resolution": {} } }).flags["pf2e-automatic-resolution"].gmOnly, true);
        scope.close(); assert.equal(hooks.size, 0);
        await assert.rejects(withPrivacy(true, ["a"], async () => { assert.ok(hooks.size); throw new Error("x"); })); assert.equal(hooks.size, 0);
    } finally { [globalThis.Hooks, globalThis.game] = before; }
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
    assert.deepEqual(got, ["prototype", "placed", "given"]);
});
