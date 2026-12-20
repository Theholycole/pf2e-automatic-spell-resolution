// Astra's batch on 2431ec7 (2026-12-20): Falling Sky's falls, Massacre's backlash and Planar Collision's roll named creatures by their actor,
// publicly, and the first two applied damage outside the hidden-token whisper. Token names where there is a token; a GM-hidden creature's
// name and amount (a hidden caster's backlash too) the GMs' alone; each creature's damage applied exactly once.
import assert from "node:assert/strict";
import test from "node:test";

import { readFileSync, readdirSync } from "node:fs";

import { applyAreaFall, applyBacklash, carryOutForcedMovement, castTokenOf, targetHiddenNow } from "../scripts/basic-save-runtime.js";
import { channelSmiteOnStrike } from "../scripts/plus-exploit-runtime.js";
import { dealThroughToken, soleToken, verifiedToken } from "../scripts/token-identity.js";
import { applyDamageWithReceipt } from "../scripts/native-damage-receipt.js";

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
        constructor(formula) { this.formula = formula; this.total = parseInt(String(formula).replace(/^\D+/, ""), 10); }
        async evaluate() { return this; }
        async toMessage(data, options = {}) { if (globalThis.__rollPost) return globalThis.__rollPost(); const message = { kind: "roll", whisper: options.messageMode === "gm" ? GMS : [], speaker: data.speaker, text: data.flavor }; messages.push(message); return message; }
    }] } };
    globalThis.ChatMessage = {
        getSpeaker: ({ actor, token } = {}) => ({ alias: (token?.document ?? token)?.name ?? actor?.name ?? null }),
        async create(data) { if (globalThis.__chatPost) return globalThis.__chatPost(); const message = { kind: "summary", whisper: data.whisper ?? [], speaker: data.speaker, text: data.content }; messages.push(message); return message; }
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

// Astra's batch on ae452c4: the caster's token is the one that cast — never the first of several twins; none known for sure, the GMs apply it.
const BACKLASH = { formula: "10[void]", caster: "20[void]" };
test("Massacre: a hidden caster with a visible linked twin listed first — its share and name stay the GMs', through the token that cast", async t => {
    const { messages, applied, creature } = world(t);
    const caster = creature("Secret Necromancer", "Hidden Caster", true), guard = creature("Real Guard", "Hooded Figure", false);
    const twin = { ...caster.token, uuid: "Scene.s.Token.twin", name: "Visible Twin", hidden: false };
    caster.actor.getActiveTokens = () => [twin, caster.token];
    const damagedThrough = [];
    const apply = caster.actor.applyDamage; caster.actor.applyDamage = function (options) { damagedThrough.push(options.token?.name); return apply.call(this, options); };
    globalThis.game.messages = new Map([["cast", { token: caster.token }]]);
    await applyBacklash({ spellName: "Massacre", sourceMessageId: "cast", sourceActorUuid: caster.actor.uuid, targets: [guard.target], backlash: BACKLASH });
    assert.deepEqual(applied, ["Real Guard", "Secret Necromancer"]);
    assert.deepEqual(damagedThrough, ["Hidden Caster"]);
    assert.doesNotMatch(publicText(messages), /Secret Necromancer|Hidden Caster|Visible Twin|20/);
    assert.match(gmText(messages), /Hidden Caster 20/);
});

test("Massacre: an off-canvas caster's own (synthetic) token, hidden — GM-only; no active tokens needed", async t => {
    const { messages, applied, creature } = world(t);
    const caster = creature("Secret Necromancer", "Hidden Caster", true), guard = creature("Real Guard", "Hooded Figure", false);
    caster.actor.token = caster.token; caster.actor.getActiveTokens = () => [];
    globalThis.game.messages = new Map();
    await applyBacklash({ spellName: "Massacre", sourceActorUuid: caster.actor.uuid, targets: [guard.target], backlash: BACKLASH });
    assert.deepEqual(applied, ["Real Guard", "Secret Necromancer"]);
    assert.doesNotMatch(publicText(messages), /Secret Necromancer|Hidden Caster|20/);
    assert.match(gmText(messages), /Hidden Caster 20/);
});

test("Massacre: two twins and nothing recorded — the caster's share is rolled for the GMs to apply by hand, never dealt through a guess", async t => {
    const { messages, applied, creature } = world(t);
    const caster = creature("Secret Necromancer", "Hidden Caster", true), guard = creature("Real Guard", "Hooded Figure", false);
    const twin = { ...caster.token, uuid: "Scene.s.Token.twin", name: "Visible Twin", hidden: false };
    caster.actor.getActiveTokens = () => [twin, caster.token];
    globalThis.game.messages = new Map();
    const result = await applyBacklash({ spellName: "Massacre", sourceActorUuid: caster.actor.uuid, targets: [guard.target], backlash: BACKLASH });
    assert.deepEqual(applied, ["Real Guard"]);
    assert.equal(result.hit.find(entry => entry.manual)?.amount, 20);
    const shown = publicText(messages), gm = gmText(messages);
    assert.match(shown, /^Massacre .*Hooded Figure 10\./m);
    assert.doesNotMatch(shown, /Secret Necromancer|Hidden Caster|Visible Twin|20/);
    assert.match(gm, /Secret Necromancer 20.*apply the caster's 20 by hand/s);
});

test("the cast token: recorded first, then the cast message's, then a token actor's own, then the only active one; never another actor's", async t => {
    const { creature } = world(t);
    const caster = creature("Caster", "Caster Token", false), other = creature("Other", "Other Token", false);
    const twin = { ...caster.token, uuid: "Scene.s.Token.twin", name: "Twin" };
    globalThis.game.messages = new Map([["cast", { token: twin }], ["foreign", { token: other.token }]]);
    caster.actor.getActiveTokens = () => [twin, caster.token];
    assert.equal((await castTokenOf({ sourceTokenUuid: caster.token.uuid, sourceMessageId: "cast" }, caster.actor)).name, "Caster Token");
    assert.equal((await castTokenOf({ sourceMessageId: "cast" }, caster.actor)).name, "Twin");
    assert.equal(await castTokenOf({ sourceMessageId: "foreign" }, caster.actor), null);
    assert.equal(await castTokenOf({ sourceTokenUuid: other.token.uuid }, caster.actor), null);
    caster.actor.getActiveTokens = () => [{ document: caster.token }];
    // (A recorded identity is authoritative: the cast message's foreign token gives none, even with one active token.)
    assert.equal(await castTokenOf({ sourceMessageId: "foreign" }, caster.actor), null);
    assert.equal((await castTokenOf({}, caster.actor)).name, "Caster Token");
    assert.equal(await castTokenOf({}, null), null);
});

test("Falling Sky: with the caster's token unknown, the public summary speaks as the spell", async t => {
    const { messages, creature } = world(t);
    const caster = creature("Secret Necromancer", "Hidden Caster", false), seen = creature("Orc Actor", "Hooded Figure", false);
    const twin = { ...caster.token, uuid: "Scene.s.Token.twin", name: "Visible Twin" };
    caster.actor.getActiveTokens = () => [twin, caster.token];
    globalThis.game.messages = new Map();
    await applyAreaFall({ spellName: "Falling Sky", sourceActorUuid: caster.actor.uuid, targets: [seen.target], areaFall: { cap: 100, multiplier: 2, type: "bludgeoning" } });
    const summary = messages.find(message => message.kind === "summary");
    assert.deepEqual(summary.speaker, { alias: "Falling Sky" });
});

test("no module script deals PF2e damage to a token outside the hidden-aware helpers", () => {
    const dir = new URL("../scripts/", import.meta.url);
    const direct = readdirSync(dir).filter(name => name.endsWith(".js") && name !== "native-damage-receipt.js")
        .flatMap(name => readFileSync(new URL(name, dir), "utf8").split("\n").map((line, index) => [name, index + 1, line]))
        .filter(([, , line]) => /\.applyDamage\(\{[^)]*\btoken\b/.test(line)).map(([name, line]) => `${name}:${line}`);
    assert.deepEqual(direct, []);
    // (Nor through a creature's first active token: Astra's batch on 48cff4b.)
    const firstTwin = readdirSync(dir).filter(name => name.endsWith(".js"))
        .flatMap(name => readFileSync(new URL(name, dir), "utf8").split("\n").map((line, index) => [name, index + 1, line]))
        .filter(([, , line]) => /(applyDamageKeepingHidden|applyDamageWithReceipt)\(.*getActiveTokens\?\.\([^)]*\)\?\.\[0\]/.test(line)).map(([name, line]) => `${name}:${line}`);
    assert.deepEqual(firstTwin, []);
});

// Astra's batch on 48cff4b: a recorded caster token is authoritative; Channel Smite+ through the Strike's own target token.
test("Massacre: the recorded hidden caster deleted (or replaced) with only a visible twin left — rolled for the GMs, nothing public", async t => {
    for (const replaced of [false, true]) {
        const { messages, applied, creature } = world(t);
        const caster = creature("Secret Necromancer", "Hidden Caster", true), guard = creature("Real Guard", "Hooded Figure", false);
        const twin = { ...caster.token, uuid: "Scene.s.Token.twin", name: "Visible Twin", hidden: false };
        caster.actor.getActiveTokens = () => [twin];
        const recorded = caster.token.uuid;
        // (Deleted: the uuid finds nothing. Replaced: the uuid now finds another actor's token.)
        const stranger = creature("Stranger", "Stranger Token", false);
        globalThis.fromUuid = async uuid => uuid === recorded ? (replaced ? stranger.token : null) : uuid === guard.target.tokenUuid ? guard.token : uuid === guard.target.actorUuid ? guard.actor : uuid === caster.actor.uuid ? caster.actor : null;
        globalThis.game.messages = new Map([["cast", { token: null, speaker: { token: "gone" } }]]);
        const result = await applyBacklash({ spellName: "Massacre", sourceTokenUuid: recorded, sourceMessageId: "cast", sourceActorUuid: caster.actor.uuid, targets: [guard.target], backlash: BACKLASH });
        assert.deepEqual(applied, ["Real Guard"], `replaced ${replaced}`);
        assert.equal(result.hit.find(entry => entry.manual)?.amount, 20);
        assert.doesNotMatch(publicText(messages), /Secret Necromancer|Hidden Caster|Visible Twin|Stranger|20/);
        assert.match(gmText(messages), /apply the caster's 20 by hand/);
    }
});

function smiteWorld(t) {
    const w = world(t);
    Object.assign(globalThis.game.user, { isGM: true, isActiveGM: true });
    globalThis.game.users.activeGM = globalThis.game.user;
    return w;
}
const smiter = () => ({ name: "Cleric", getFlag: () => ({ actions: 2, dice: "2d6", type: "spirit", name: "Channel Smite" }), unsetFlag: async () => {} });
const strike = (actor, token) => ({ actor: smiter(), flags: { pf2e: { context: { type: "attack-roll", options: ["item:melee"], outcome: "success", target: { actor: actor.uuid, ...(token ? { token } : {}) } } } } });

test("Channel Smite+: a hidden target with a visible linked twin listed first — through the Strike's token, named by it, all GM-only", async t => {
    const { messages, applied, creature } = smiteWorld(t);
    const foe = creature("Secret Monster", "Hidden Foe", true);
    foe.actor.getActiveTokens = () => [{ ...foe.token, name: "Visible Twin", hidden: false, uuid: "Scene.s.Token.twin" }, foe.token];
    await channelSmiteOnStrike(strike(foe.actor, foe.token.uuid));
    assert.deepEqual(applied, ["Secret Monster"]);
    assert.equal(publicText(messages), "");
    assert.match(gmText(messages), /Channel Smite<\/strong>: Hidden Foe[\s\S]*Hidden Foe takes/);
    assert.doesNotMatch(gmText(messages), /Visible Twin|Secret Monster/);
});

test("Channel Smite+: a visible target is public by its token's name; no target token and twins — the GMs apply it", async t => {
    const { messages, applied, creature } = smiteWorld(t);
    const foe = creature("Orc Actor", "Hooded Figure", false);
    await channelSmiteOnStrike(strike(foe.actor, foe.token.uuid));
    assert.deepEqual(applied, ["Orc Actor"]);
    assert.match(publicText(messages), /Channel Smite<\/strong>: Hooded Figure/);
    assert.doesNotMatch(publicText(messages), /Orc Actor/);
    messages.length = 0; applied.length = 0;
    foe.actor.getActiveTokens = () => [{ ...foe.token, uuid: "Scene.s.Token.twin", name: "Twin" }, foe.token];
    await channelSmiteOnStrike(strike(foe.actor, null));
    assert.deepEqual(applied, []);
    assert.equal(publicText(messages), "");
    assert.match(gmText(messages), /Orc Actor's token couldn't be identified for sure.*Apply \d+ damage by hand/);
});

test("verifiedToken / soleToken / dealThroughToken: a known token is authoritative; with nothing known, only a sole token", async t => {
    const { messages, applied, creature } = world(t);
    const a = creature("A", "A Token", false), b = creature("B", "B Token", false);
    assert.equal((await verifiedToken(a.actor, { tokenUuid: a.token.uuid })).name, "A Token");
    assert.equal(await verifiedToken(a.actor, { tokenUuid: b.token.uuid }), null);
    assert.equal(await verifiedToken(a.actor, { tokenUuid: "Scene.s.Token.gone" }), null);
    assert.equal(await verifiedToken(a.actor, { token: b.token }), null);
    assert.equal(soleToken(a.actor).name, "A Token");
    a.actor.getActiveTokens = () => [a.token, { ...a.token, uuid: "Scene.s.Token.twin" }];
    assert.equal(soleToken(a.actor), null);
    a.actor.token = a.token;
    assert.equal(soleToken(a.actor).name, "A Token");
    delete a.actor.token;
    const healed = await dealThroughToken(a.actor, { roll: 5, label: "Heal", apply: { damage: -5 } });
    assert.deepEqual([healed.applied, applied.length], [false, 0]);
    assert.match(gmText(messages), /<strong>Heal<\/strong>: A's token couldn't be identified for sure.*Apply 5 healing by hand/);
});

// Astra's review of dc67da9: Mutilate's caster damage ("1d4 slashing damage to you") runs inside the card's apply method; the block is run on
// its own here, as in Astra's repro, with the names it uses in scope.
const casterDamageBlock = readFileSync(new URL("../scripts/basic-save-runtime.js", import.meta.url), "utf8")
    .split("if (state.damage?.casterDamage && !state.casterDamageResult) {")[1].split("await this.#updateCard(card, state);")[0];
async function runCasterDamage(state) {
    const escapeHTML = String, MODULE_ID = "pf2e-automatic-resolution", randomID = () => "marker";
    let damageApplied = false;
    void [escapeHTML, MODULE_ID, randomID, castTokenOf, applyDamageWithReceipt];
    await eval(`(async () => {${casterDamageBlock}})()`);
    return damageApplied;
}
for (const mode of ["visible", "hidden", "twin", "deleted"]) {
    test(`Mutilate caster damage: ${mode} caster`, async t => {
        const { messages, applied, creature } = world(t);
        const { actor, token } = creature("True Caster", mode === "visible" ? "Hooded Caster" : "Hidden Caster", mode !== "visible");
        const twin = { ...token, name: "Visible Twin", uuid: "Scene.s.Token.twin", hidden: false };
        actor.getActiveTokens = () => mode === "twin" ? [twin, token] : mode === "deleted" ? [twin] : [token];
        if (mode === "deleted") { const find = globalThis.fromUuid; globalThis.fromUuid = async uuid => uuid === token.uuid ? null : find(uuid); }
        const state = { spellName: "Mutilate", sourceActorUuid: actor.uuid, sourceTokenUuid: token.uuid, damage: { casterDamage: { formula: "3", type: "slashing" } } };
        const damageApplied = await runCasterDamage(state);
        if (mode === "visible") {
            assert.deepEqual([damageApplied, applied], [true, ["True Caster"]]);
            assert.match(publicText(messages), /Hooded Caster[\s\S]*caster's own damage \(Hooded Caster\)[\s\S]*Hooded Caster takes 3/);
            assert.doesNotMatch(publicText(messages), /True Caster/);
            return;
        }
        assert.equal(publicText(messages), "", mode);
        if (mode === "deleted") {
            assert.deepEqual([damageApplied, applied, state.casterDamageResult.manual], [false, [], true]);
            assert.match(gmText(messages), /couldn't be identified for sure; apply 3 by hand/);
            assert.equal(messages.filter(message => /by hand/.test(message.text)).length, 1);
        } else {
            assert.deepEqual([damageApplied, applied], [true, ["True Caster"]]);
            assert.match(gmText(messages), /Hidden Caster takes 3/);
            assert.doesNotMatch(gmText(messages), /Visible Twin/);
        }
    });
}

// Astra's review of b825e62: the by-hand amount reaches a GM even when the roll's message is vetoed or throws — the same total, no reroll.
for (const failure of ["vetoed", "throws"]) {
    test(`Mutilate caster damage: unknown token and the roll message ${failure} — a GM whisper with the same 3; chat failing too — a local warning`, async t => {
        for (const chatFails of [false, true]) {
            const { messages, applied, creature } = world(t);
            const { actor, token } = creature("True Caster", "Hidden Caster", true);
            actor.getActiveTokens = () => [{ ...token, name: "Visible Twin", uuid: "Scene.s.Token.twin", hidden: false }];
            const find = globalThis.fromUuid; globalThis.fromUuid = async uuid => uuid === token.uuid ? null : find(uuid);
            const warnings = []; const priorUi = globalThis.ui;
            globalThis.ui = { notifications: { warn: text => warnings.push(text) } };
            let rolls = 0; const Roll = CONFIG.Dice.rolls[0], evaluate = Roll.prototype.evaluate;
            Roll.prototype.evaluate = async function () { rolls += 1; return evaluate.call(this); };
            globalThis.__rollPost = failure === "vetoed" ? async () => null : async () => { throw new Error("post failed"); };
            if (chatFails) globalThis.__chatPost = async () => { throw new Error("chat down"); };
            t.after(() => { delete globalThis.__rollPost; delete globalThis.__chatPost; globalThis.ui = priorUi; Roll.prototype.evaluate = evaluate; });
            const state = { spellName: "Mutilate", sourceActorUuid: actor.uuid, sourceTokenUuid: token.uuid, damage: { casterDamage: { formula: "3", type: "slashing" } } };
            const damageApplied = await runCasterDamage(state);
            delete globalThis.__rollPost; delete globalThis.__chatPost; globalThis.ui = priorUi; Roll.prototype.evaluate = evaluate;
            assert.deepEqual([damageApplied, applied, state.casterDamageResult.manual, state.casterDamageResult.total, rolls], [false, [], true, 3, 1]);
            assert.equal(publicText(messages), "");
            if (chatFails) {
                assert.equal(messages.length, 0);
                assert.equal(warnings.length, 1);
                assert.match(warnings[0], /apply 3 by hand/);
            } else {
                assert.equal(warnings.length, 0);
                assert.equal(messages.length, 1);
                assert.match(gmText(messages), /apply 3 by hand/);
            }
        }
    });
}

test("Mutilate caster damage: unknown token, the roll message delivered — that one GM message only, no fallback", async t => {
    const { messages, creature } = world(t);
    const { actor, token } = creature("True Caster", "Hidden Caster", true);
    actor.getActiveTokens = () => [{ ...token, name: "Visible Twin", uuid: "Scene.s.Token.twin", hidden: false }];
    const find = globalThis.fromUuid; globalThis.fromUuid = async uuid => uuid === token.uuid ? null : find(uuid);
    const warnings = []; const priorUi = globalThis.ui;
    globalThis.ui = { notifications: { warn: text => warnings.push(text) } };
    t.after(() => { globalThis.ui = priorUi; });
    const state = { spellName: "Mutilate", sourceActorUuid: actor.uuid, sourceTokenUuid: token.uuid, damage: { casterDamage: { formula: "3", type: "slashing" } } };
    await runCasterDamage(state);
    assert.deepEqual([messages.length, messages[0].kind, warnings.length], [1, "roll", 0]);
    assert.match(gmText(messages), /apply 3 by hand/);
});
