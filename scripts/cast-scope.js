// What happens on this client while one cast's work runs: whether it has changed anything yet, and, for a secret cast, every card and roll of its creatures whispered to the GMs.
// PF2e posts its own messages for saves and damage, and a ritual's drink casts other spells, so this watches the documents as they're made instead of asking each step to remember.
import { MODULE_ID } from "./runtime-utils.js";
import { gmUserIds } from "./native-damage-receipt.js";

const idOf = actor => typeof actor === "string" ? actor.split(".").pop() : actor?.id ?? null;
/** Whether an Effect came from a secret cast: its controls' cards and rolls stay with the GMs too. */
export const isGmOnly = document => document?.flags?.[MODULE_ID]?.gmOnly === true;

/** actors: the cast's creatures (actors or UUIDs). Close the scope when the work ends. */
export function openCastScope({ actors = [], secret = false } = {}) {
    const ids = new Set(actors.map(idOf).filter(Boolean)), hooks = [];
    let wrote = false;
    const on = (name, work) => hooks.push([name, Hooks.on(name, (...args) => { work(...args); })]);
    const ours = item => ids.has(item?.actor?.id ?? item?.parent?.id);
    on("preCreateItem", item => {
        if (!ours(item)) return;
        wrote = true;
        if (secret && item.type === "effect" && item.flags?.[MODULE_ID]) item.updateSource({ flags: { [MODULE_ID]: { gmOnly: true } } });
    });
    for (const name of ["preUpdateItem", "preDeleteItem"]) on(name, item => { if (ours(item)) wrote = true; });
    on("preUpdateActor", actor => { if (ids.has(actor?.id)) wrote = true; });
    for (const name of ["preCreateActor", "preCreateToken", "preCreateRegion", "preCreateRegionBehavior", "preUpdateRegionBehavior", "preCreateJournalEntry"]) on(name, () => { wrote = true; });
    on("preCreateChatMessage", message => {
        if (!ids.has(message.speaker?.actor)) return;
        const rolled = message.rolls?.length > 0;
        // (A save already rolled counts: trying again would roll it twice.)
        if (rolled) wrote = true;
        // (What someone types meanwhile has neither rolls nor markup.)
        if (secret && (rolled || /<\w/.test(String(message.content ?? "")))) message.updateSource({ whisper: gmUserIds() });
    });
    return { get wrote() { return wrote; }, close() { for (const [name, id] of hooks.splice(0)) Hooks.off(name, id); } };
}
/** Run an Effect's or a record's control as privately as its cast was. */
export async function withPrivacy(secret, actors, work) {
    if (!secret) return await work();
    const scope = openCastScope({ actors, secret: true });
    try { return await work(); } finally { scope.close(); }
}
