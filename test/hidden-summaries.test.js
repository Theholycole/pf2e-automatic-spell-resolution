// Astra's batch on 2431ec7 (2026-12-20): Falling Sky's falls, Massacre's backlash and Planar Collision's roll named creatures by their actor,
// publicly, and the first two applied damage outside the hidden-token whisper. Token names where there is a token; a GM-hidden creature's
// name and amount (a hidden caster's backlash too) the GMs' alone; each creature's damage applied exactly once.
import assert from "node:assert/strict";
import test from "node:test";

import { applyAreaFall, applyBacklash, carryOutForcedMovement, targetHiddenNow } from "../scripts/basic-save-runtime.js";

const GMS = ["gm", "gm2"];
function world(t) {
    const prior = Object.fromEntries(["fromUuid", "CONFIG", "ChatMessage", "Hooks", "game", "canvas", "foundry"].map(key => [key, globalThis[key]]));
    t.after(() => Object.assign(globalThis, prior));
    const messages = [], hooks = new Map(), docs = new Map();
    globalThis.Hooks = { on(event, fn) { hooks.set(event, fn); return event; }, off(event) { hooks.delete(event); } };
    globalThis.game = { user: { id: "gm" }, users: [{ id: "gm", isGM: true }, { id: "gm2", isGM: true }, { id: "player", isGM: false }] };
    globalThis.canvas = { grid: { size: 100 }, dimensions: { distance: 5 }, tokens: { placeables: [] } };
    globalThis.fromUuid = async uuid => docs.get(uuid) ?? null;
    let serial = 0;
    globalThis.foundry = { utils: { escapeHTML: String, randomID: () => `id-${++serial}`, deepClone: structuredClone } };
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
        constructor(formula) { this.formula = formula; this.total = parseInt(formula, 10); }
        async evaluate() { return this; }
        async toMessage(data, options = {}) { messages.push({ kind: "roll", whisper: options.messageMode === "gm" ? GMS : [], speaker: data.speaker, text: data.flavor }); }
    }] } };
    globalThis.ChatMessage = {
        getSpeaker: ({ actor, token } = {}) => ({ alias: (token?.document ?? token)?.name ?? actor?.name ?? null }),
        async create(data) { messages.push({ kind: "summary", whisper: data.whisper ?? [], speaker: data.speaker, text: data.content }); }
    };
    // PF2e's applyDamage: its damage-taken message goes through preCreateChatMessage (the module's hidden-token whisper) first.
    const applied = [];
    const creature = (name, tokenName, hidden, extra = {}) => {
        const actor = { name, uuid: `Actor.${name}`, modeOfBeing: "living", system: { attributes: { hp: { value: 30 } } }, hasCondition: () => false,
            async applyDamage({ damage, token, rollOptions }) {
                applied.push(name);
                const message = { id: `taken-${applied.length}`, whisper: [], updateSource(changes) { Object.assign(this, changes); },
                    flags: { pf2e: { context: { type: "damage-taken", options: [...rollOptions] }, appliedDamage: { uuid: this.uuid, updates: [{ path: "system.attributes.hp.value", value: damage.total }] } } } };
                hooks.get("preCreateChatMessage")?.(message);
                messages.push({ kind: "damage-taken", whisper: message.whisper, text: `${(token?.document ?? token)?.name ?? name} takes ${damage.total} damage.` });
                hooks.get("updateActor")?.(this, {}, { damageTaken: damage.total }, "gm");
                hooks.get("createChatMessage")?.(message);
            },
            ...extra };
        const token = { uuid: `Scene.s.Token.${name}`, documentName: "Token", name: tokenName, hidden, elevation: 30, actor, x: 0, y: 0, width: 1, height: 1,
            async update(changes) { Object.assign(this, changes); } };
        actor.getActiveTokens = () => [{ document: token }];
        docs.set(actor.uuid, actor); docs.set(token.uuid, token);
        return { actor, token, target: { actorUuid: actor.uuid, tokenUuid: token.uuid, name } };
    };
    return { messages, applied, hooks, creature };
}
const publicText = messages => messages.filter(message => !message.whisper.length).map(message => `${message.speaker?.alias ?? ""} ${message.text}`).join("\n");
const gmText = messages => messages.filter(message => message.whisper.length).map(message => { assert.deepEqual(message.whisper, GMS); return message.text; }).join("\n");

test("Falling Sky: a mixed cast's hidden creature is the GMs' alone; token names; one fall each", async t => {
    const { messages, applied, hooks, creature } = world(t);
    const caster = creature("Caster Actor", "Caster Token", false);
    const seen = creature("Orc Actor", "Hooded Figure", false), secret = creature("Secret Monster", "Lurking Shape", true);
    await applyAreaFall({ spellName: "Falling Sky", sourceActorUuid: caster.actor.uuid, targets: [seen.target, secret.target], areaFall: { cap: 100, multiplier: 2, type: "bludgeoning" } });
    assert.deepEqual(applied, ["Orc Actor", "Secret Monster"]);
    const shown = publicText(messages), gm = gmText(messages);
    assert.match(shown, /Hooded Figure falls 30 feet \(30 bludgeoning\)/);
    assert.match(shown, /Hooded Figure takes 30 damage/);
    assert.doesNotMatch(shown, /Secret Monster|Lurking Shape|Orc Actor/);
    assert.match(gm, /Lurking Shape falls 30 feet/);
    assert.match(gm, /Lurking Shape takes 30 damage/);
    assert.equal(hooks.size, 0);
});

test("Massacre backlash: hidden target and hidden caster are the GMs'; the visible one public by token name; one hit each", async t => {
    const { messages, applied, hooks, creature } = world(t);
    const caster = creature("Necromancer Actor", "Robed Caster", true);
    const seen = creature("Orc Actor", "Hooded Figure", false), secret = creature("Secret Monster", "Lurking Shape", true);
    await applyBacklash({ spellName: "Massacre", sourceActorUuid: caster.actor.uuid, targets: [seen.target, secret.target], backlash: { formula: "10[void]", caster: "20[void]" } });
    assert.deepEqual(applied, ["Orc Actor", "Secret Monster", "Necromancer Actor"]);
    const shown = publicText(messages), gm = gmText(messages);
    assert.match(shown, /Massacre.*killed no one: it turns back — Hooded Figure 10\./s);
    assert.doesNotMatch(shown, /Secret Monster|Lurking Shape|Necromancer|Robed Caster|20/);
    assert.match(gm, /Lurking Shape 10, Robed Caster 20/);
    assert.match(gm, /Robed Caster takes 20 damage/);
    assert.equal(hooks.size, 0);
});

test("Massacre backlash, nobody hidden: one public summary by token names, no GM copy", async t => {
    const { messages, creature } = world(t);
    const caster = creature("Necromancer Actor", "Robed Caster", false), seen = creature("Orc Actor", "Hooded Figure", false);
    await applyBacklash({ spellName: "Massacre", sourceActorUuid: caster.actor.uuid, targets: [seen.target], backlash: { formula: "10[void]", caster: "20[void]" } });
    assert.equal(gmText(messages), "");
    assert.match(publicText(messages), /Robed Caster .*Hooded Figure 10, Robed Caster 20/s);
});

test("Planar Collision: the collision roll names the token, and a hidden token's roll and damage are the GMs'", async t => {
    const { messages, applied, hooks, creature } = world(t);
    for (const hidden of [false, true]) {
        messages.length = 0; applied.length = 0;
        const pushed = creature(`Secret Monster ${hidden}`, "Hooded Figure", hidden);
        // (At the scene's left edge, pushed away from a point to its right: the edge stops it with all 20 feet left.)
        pushed.token.parent = { grid: { size: 100, distance: 5 }, dimensions: { sceneRect: { x: 0, y: 0, width: 1000, height: 1000 } }, tokens: [] };
        const state = { spellName: "Planar Collision", forcedPoint: { x: 500, y: 50 } };
        const done = await carryOutForcedMovement(state, pushed.target, { kind: "push", distance: 20, stopped: { damage: "bludgeoning" } }, pushed.token);
        assert.equal(done.stoppedBy, "edge");
        assert.equal(done.collision, 20);
        assert.deepEqual(applied, [`Secret Monster ${hidden}`]);
        const roll = messages.find(message => message.kind === "roll");
        assert.match(roll.text, /Hooded Figure hits a firm surface \(20 feet left\)/);
        assert.doesNotMatch(roll.text, /Secret Monster/);
        assert.deepEqual(roll.whisper, hidden ? GMS : []);
        assert.deepEqual(messages.find(message => message.kind === "damage-taken").whisper, hidden ? GMS : []);
        assert.equal(hooks.size, 0);
    }
});

test("a target counts as hidden when its snapshot says so or its token was hidden since; its duration and condition rolls go to the GMs", t => {
    const prior = globalThis.fromUuidSync;
    t.after(() => { globalThis.fromUuidSync = prior; });
    const tokens = { "Scene.s.Token.later": { hidden: true }, "Scene.s.Token.seen": { hidden: false } };
    globalThis.fromUuidSync = uuid => tokens[uuid] ?? null;
    assert.equal(targetHiddenNow({ hidden: true, tokenUuid: "Scene.s.Token.seen" }), true);
    assert.equal(targetHiddenNow({ tokenUuid: "Scene.s.Token.later" }), true);
    assert.equal(targetHiddenNow({ tokenUuid: "Scene.s.Token.seen" }), false);
    assert.equal(targetHiddenNow({ tokenUuid: "Scene.s.Token.gone" }), false);
    globalThis.fromUuidSync = () => { throw new Error("no canvas"); };
    assert.equal(targetHiddenNow({ tokenUuid: "Scene.s.Token.later" }), false);
});
