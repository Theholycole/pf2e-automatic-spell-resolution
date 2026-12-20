// Which token a creature's damage, healing or roll goes through (Astra's Spell reviews on ae452c4 and 48cff4b, 2026-12-20): a recorded or
// known token is authoritative — it must still be there and still be that creature's, else none —; with nothing recorded, a token actor's own
// token, then the creature's only token on the scene. Never the first of several twins: none known for sure, the GMs apply it by hand, and
// nothing names the creature publicly.
import { applyDamageKeepingHidden, tokenHidden } from "./native-damage-receipt.js";

const MODULE = "pf2e-automatic-resolution";
export const tokenDocument = token => token?.document ?? token ?? null;

/** Whether this token stands for this actor (the same actor, the same uuid, or a linked token of that actor). */
export function tokenBelongs(token, actor) {
    const doc = tokenDocument(token), owner = doc?.actor ?? token?.actor;
    if (!doc || !actor) return false;
    return owner === actor || (!!owner?.uuid && owner.uuid === actor.uuid) || (doc.actorLink === true && !!actor.id && doc.actorId === actor.id);
}

/** With nothing recorded: a token actor's own token, else the actor's only token on the scene; null when none or several. */
export function soleToken(actor) {
    if (!actor) return null;
    const own = tokenDocument(actor.token);
    if (own && tokenBelongs(own, actor)) return own;
    const active = (actor.getActiveTokens?.(true, true) ?? []).map(tokenDocument).filter(doc => tokenBelongs(doc, actor));
    return active.length === 1 ? active[0] : null;
}

/**
 * The token for an actor. `token` or `tokenUuid` given (recorded, the message's, the targeted one): that one if it is still there and still the
 * actor's, else null — no fallback. Neither given: soleToken.
 */
export async function verifiedToken(actor, { token = null, tokenUuid = null } = {}) {
    if (!actor) return null;
    if (token || tokenUuid) {
        let doc = tokenDocument(token);
        if (!doc && tokenUuid) { try { doc = tokenDocument(await fromUuid(tokenUuid)); } catch (_) { doc = null; } }
        return doc && tokenBelongs(token && tokenDocument(token) === doc ? token : doc, actor) ? doc : null;
    }
    return soleToken(actor);
}

/**
 * A token for a damage call that must have one, or a throw before anything is written. (PF2e's applyDamage writes the Hit Points first and
 * reads the token's name for its message afterwards: no token means a silent write and a throw — and a twin means the wrong token's name.)
 */
export function requireToken(actor, token) {
    const doc = tokenDocument(token);
    if (!doc) throw new Error(`${actor?.name ?? "The creature"}: its token couldn't be identified for sure (none on the scene, or more than one); nothing was applied — the GM applies it by hand.`);
    return doc;
}

const gmIds = () => { const users = game.users?.contents ?? [...(game.users ?? [])]; return users.filter(user => user.isGM).map(user => user.id); };
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

/**
 * Damage (or healing: a negative amount) to an actor through its verified token, with its roll message.
 * - `roll`: a DamageRoll/Roll (or a number with no message).
 * - `known`: { token } or { tokenUuid } when the source names the token; omitted, soleToken.
 * - `message`: { speaker, flavor: name => html } — the roll's message, naming the creature by its token's name; GM-only when that token is
 *   hidden or unknown.
 * - `apply`: applyDamage options besides damage and token.
 * No token known for sure: nothing applied; the GMs are told the amount to apply by hand. Returns { applied, token, amount }.
 */
export async function dealThroughToken(actor, { roll, known, message = null, apply = {}, label = "" } = {}) {
    const token = await verifiedToken(actor, known ?? {});
    const amount = typeof roll === "number" ? roll : Number(roll?.total ?? 0);
    const secret = !token || tokenHidden(token);
    if (message && typeof roll?.toMessage === "function") {
        try { await roll.toMessage({ speaker: message.speaker, flavor: message.flavor(token?.name || actor.name) }, secret ? { messageMode: "gm" } : {}); } catch (_) {}
    }
    if (!token) {
        const healing = Number(apply.damage ?? amount) < 0;
        const shown = Math.abs(Number(apply.damage ?? amount));
        try {
            await ChatMessage.create({ speaker: message?.speaker ?? {}, whisper: gmIds(), flags: { [MODULE]: { manualDamage: { actorUuid: actor.uuid, amount: shown, healing } } },
                content: `<p>${label ? `<strong>${escape(label)}</strong>: ` : ""}${escape(actor.name)}'s token couldn't be identified for sure (none on the scene, or more than one). Apply ${shown} ${healing ? "healing" : "damage"} by hand.</p>` });
        } catch (_) {}
        return { applied: false, token: null, amount };
    }
    await applyDamageKeepingHidden(actor, { damage: roll, ...apply, token });
    return { applied: true, token, amount };
}
