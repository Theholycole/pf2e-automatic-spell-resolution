/** Observe PF2e's own application, including overkill, temporary HP and stamina.
 * Never reconstruct damage by subtracting actor HP or re-running IWR.
 */
/** The GMs' user ids (a GM-only whisper). */
export const gmUserIds = () => (game.users?.filter?.(user => user.isGM) ?? []).map(user => user.id);
/** Whether a token (placeable or document) is GM-hidden. */
export const tokenHidden = token => (token?.document ?? token)?.hidden === true;

// (2026-12-20 live check, Astra's Spell review 1: PF2e posts "X takes N damage" for everyone unless its secret-damage setting is on,
// whatever the token's visibility — a GM-hidden target's, marked by `marker` among the roll options, is whispered to the GMs before it is
// created, so no player ever gets it.) Returns the hook id, or null when the token isn't hidden.
function whisperHiddenDamage(token, marker, gmOnly = false) {
    if (!gmOnly && !tokenHidden(token)) return null;
    return Hooks.on("preCreateChatMessage", message => {
        const context = message.flags?.pf2e?.context;
        if (context?.type !== "damage-taken" || !context.options?.includes(marker)) return;
        message.updateSource({ whisper: gmUserIds() });
    });
}

// PF2e names the damaged creature by its token, and fails after taking the Hit Points when it gets none. Without one given: the creature's own token, its only one on
// the scene, or (none there, such as a ritual's caster, or several to choose from) its prototype token. (gmOnly: a secret ritual's damage, its message to the GMs.)
const withToken = async (actor, options) => {
    if (options.token) return options;
    const placed = actor.getActiveTokens?.(true, true) ?? [];
    return { ...options, token: actor.token ?? (placed.length === 1 ? placed[0] : await actor.getTokenDocument?.()) };
};

let quietSerial = 0;
const USES = new WeakMap();
/** One roll's id, for a roll applied to several creatures as a number: with it, a stand and its user, who share Hit Points, count it once. */
export const rollUse = roll => { if (!USES.has(roll)) USES.set(roll, `spell:${foundry.utils.randomID()}`); return USES.get(roll); };
/** PF2e's applyDamage with no receipt (Falling Sky's fall, Massacre's backlash), its damage-taken message the GMs' when the token is hidden.
 * (Astra's batch on 2431ec7: those paths called actor.applyDamage directly, so a hidden token's message stayed public.) */
export async function applyDamageKeepingHidden(actor, given) {
    const options = await withToken(actor, given);
    const marker = `pf2e-auto-quiet:${Date.now()}-${++quietSerial}`;
    const secretHook = whisperHiddenDamage(options.token, marker, options.gmOnly);
    try {
        return await actor.applyDamage({ ...options, rollOptions: new Set([...(options.rollOptions ?? []), marker]) });
    } finally {
        if (secretHook !== null) Hooks.off("preCreateChatMessage", secretHook);
    }
}

export async function applyDamageWithReceipt(actor, given, applicationId) {
    const options = await withToken(actor, given);
    const marker = `pf2e-auto-application:${applicationId}`;
    const updates = [];
    const receipts = [];
    const userId = game.user.id;
    const updateHook = Hooks.on("updateActor", (document, _changes, context, authorId) => {
        if (document.uuid === actor.uuid && Number.isFinite(context.damageTaken)) {
            updates.push({ amount: context.damageTaken, authorId });
        }
    });
    const chatHook = Hooks.on("createChatMessage", message => {
        const context = message.flags?.pf2e?.context;
        if (context?.type === "damage-taken" && context.options?.includes(marker)) receipts.push(message);
    });
    const secretHook = whisperHiddenDamage(options.token, marker, options.gmOnly);
    try {
        // (The roll's damage types among its options, as PF2e's own rolled damage carries them: what reads the damage-taken message — a life link
        // moving it on, a fury's curse — knows its type without asking the GM.)
        const types = [...new Set((options.damage?.instances ?? []).map(instance => instance.type).filter(Boolean))].map(type => `item:damage:type:${type}`);
        await actor.applyDamage({ ...options, rollOptions: new Set([...(options.rollOptions ?? []), ...types, marker]) });
        const message = receipts.length === 1 ? receipts[0] : null;
        const native = message?.flags?.pf2e?.appliedDamage;
        // (0: a stand or its user, all of whose damage the other of them already took from the Hit Points they share.)
        const healthChanges = native?.updates?.filter(update => /^system\.attributes\.hp\./.test(update.path) && update.value !== 0) ?? [];
        // A matching receipt proves completion. Multiple actor updates are ambiguous
        // (for example another client applying damage simultaneously); never guess.
        if (!message || (native && native.uuid !== actor.uuid) || updates.length > 1
            || (updates.length === 1 && updates[0].authorId !== userId)
            || (updates.length === 0 && healthChanges.length > 0)
            || (updates.length === 1 && healthChanges.length === 0 && updates[0].amount >= 0)) {
            throw new Error("PF2e damage completed without an unambiguous application receipt; review is required.");
        }
        const amount = updates[0]?.amount ?? 0;
        // PF2e damageTaken includes healing attempted beyond maximum HP. Its
        // own undo receipt records the actual HP restoration after that cap.
        const healing = amount < 0 ? healthChanges.filter(update => update.path === "system.attributes.hp.value")
            .reduce((total, update) => total + Math.max(0, -update.value), 0) : 0;
        // PF2e's own record of the IWR it applied (the damage-taken message's `data-applications`): what a typed portion of the
        // damage became, read rather than recomputed. (No record: PF2e applied no IWR.)
        let iwr = [];
        const applications = /data-applications="([^"]*)"/.exec(String(message.content ?? ""))?.[1];
        if (applications) {
            try { iwr = JSON.parse(applications.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")); } catch (_) { iwr = null; }
            if (!Array.isArray(iwr)) iwr = null;
        }
        return { applicationId, messageId: message.id, status: "confirmed",
            damage: Math.max(0, amount), healing,
            persistentIds: [...(native?.persistent ?? [])], iwr };
    } finally {
        Hooks.off("updateActor", updateHook);
        Hooks.off("createChatMessage", chatHook);
        if (secretHook !== null) Hooks.off("preCreateChatMessage", secretHook);
    }
}

export function confirmedDamageSummary(state) {
    const seen = new Set();
    let damage = 0, healing = 0;
    let incomplete = state.status !== "completed" || state.reviewRequired === true;
    for (const target of state.targets ?? []) {
        for (const result of target.damageResults ?? []) {
            const receipt = result.receipt;
            if (receipt?.status !== "confirmed" || !receipt.applicationId) { incomplete = true; continue; }
            if (seen.has(receipt.applicationId)) continue;
            seen.add(receipt.applicationId);
            damage += receipt.damage;
            healing += receipt.healing;
        }
    }
    return { damage, healing, incomplete };
}
