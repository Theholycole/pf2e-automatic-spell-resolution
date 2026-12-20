// Claims settled by one GM (2026-12-20, Astra's batch-10 review 4): a use that must happen once across every client — a casting-rule card, a
// Spell Reservoir weapon, an item's limited cast — is claimed from the coordinating GM, who serializes claims per document and key, records
// them on the document (so a reload keeps them) and reads the record back before granting it. The claimer then does the work and settles the
// claim: "done" (once-only uses) or "release" (a lock held only while it ran); a throw releases it. A claim held by a user no longer
// connected can be taken over.
import { MODULE_ID } from "./runtime-utils.js";
import { coordinatorId } from "./ongoing-core.js";

const QUERY = `${MODULE_ID}.claim`;
const jobs = new Map();
const serial = (key, work) => {
    const run = (jobs.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    jobs.set(key, run);
    run.finally(() => { if (jobs.get(key) === run) jobs.delete(key); }).catch(() => {});
    return run;
};
const safeKey = key => String(key).replace(/[^A-Za-z0-9_-]/g, "_");
const usersOf = () => game.users?.contents ?? [...(game.users ?? [])];
const userOf = id => game.users?.get?.(id) ?? usersOf().find(user => user.id === id) ?? null;

// (The GM's record: in memory — what it decides by while it's connected — and on the document, so a reload keeps it.)
const memory = new Map();
const getPath = (doc, path) => path.split(".").reduce((at, part) => at?.[part], doc);
const newToken = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);

/** The GM's side: claim, done, release or reset one key on one document (a uuid, or the document itself on the GM's own client). Every write
 * is read back (batch 11): a claim not saved isn't granted, a "done" not saved is reported, and a pending claim left by a failed release or
 * a lost client is taken over after STALE ms; a GM's reset clears the record and this GM's memory of it. */
const STALE = 10 * 60 * 1000;
export async function settleClaim({ uuid, doc: given = null, key, op, token = null }, userId) {
    const slot = safeKey(key);
    const id = uuid ?? given?.uuid ?? given?.id ?? "doc";
    const at = `${id}:${slot}`;
    return serial(at, async () => {
        const doc = given ?? (uuid ? await fromUuid(uuid).catch(() => null) : null);
        if (!doc) return { ok: false, why: "gone" };
        const path = `flags.${MODULE_ID}.claims.${slot}`;
        const stored = async () => getPath((uuid && !given ? await fromUuid(uuid).catch(() => null) : null) ?? doc, path) ?? null;
        const held = memory.get(at) ?? await stored();
        // (Saved and read back; true when the record now matches.)
        const write = async (value) => {
            try { await doc.update?.(value ? { [path]: value } : { [`flags.${MODULE_ID}.claims.-=${slot}`]: null }); }
            catch (error) { console.warn(`${MODULE_ID} | A claim couldn't be saved on ${doc.name ?? id}.`, error); }
            const now = await stored();
            return value ? now?.status === value.status && now?.token === value.token : !now;
        };
        if (op === "reset") {
            if (!userOf(userId)?.isGM) return { ok: false, why: "only a GM resets it" };
            // (Batch 12: the memory goes only once the reset is read back — a failed reset keeps refusing.)
            if (!(await write(null))) return { ok: false, why: "unsaved" };
            memory.delete(at);
            return { ok: true };
        }
        if (op === "claim") {
            if (held?.status === "done") return { ok: false, why: "done" };
            const live = held?.status === "pending" && Date.now() - Number(held.at ?? 0) < STALE && (held.by === userId || userOf(held.by)?.active !== false);
            if (live) return { ok: false, why: "busy" };
            const fresh = newToken();
            const record = { status: "pending", token: fresh, by: userId, at: Date.now() };
            if (!(await write(record))) return { ok: false, why: "unsaved" };
            memory.set(at, record);
            return { ok: true, token: fresh };
        }
        if (!held || held.token !== token) return { ok: false, why: "not yours" };
        if (op === "done") {
            const record = { status: "done", token, by: held.by, at: Date.now() };
            // (Held as done in memory either way — it ran — so this GM refuses a repeat; an unsaved one is reported for the GM to check.)
            memory.set(at, record);
            return (await write(record)) ? { ok: true } : { ok: false, why: "unsaved" };
        }
        // (A release: the record cleared; one that won't clear is marked free in this GM's memory and goes stale for the next.)
        if (await write(null)) { memory.delete(at); return { ok: true }; }
        memory.set(at, { status: "released", token: null, at: Date.now() });
        return { ok: false, why: "unsaved" };
    });
}

export function registerClaims() {
    CONFIG.queries ??= {};
    CONFIG.queries[QUERY] = (data, { user } = {}) => settleClaim(data, user?.id ?? data?.userId ?? null);
}

async function ask(data) {
    const id = coordinatorId(usersOf()) ?? (game.user?.isGM ? game.user.id : null);
    if (!id) throw new Error("A GM must be connected for this.");
    if (id === game.user.id) return settleClaim(data, game.user.id);
    const { doc, ...sent } = data;
    if (!sent.uuid) throw new Error("This can't be claimed from the GM (it has no document id).");
    return userOf(id).query(QUERY, { ...sent, userId: game.user.id }, { timeout: 15000 });
}

/** Runs `work` under a claim on `doc`/`key`. once: a use that's spent when it ran (a later claim is refused). */
export async function withClaim(doc, key, work, { once = true, used = "That was already used.", busy = "That's already being used — try again in a moment." } = {}) {
    if (!doc) throw new Error("Nothing to claim.");
    const where = { uuid: doc.uuid ?? null, doc };
    const got = await ask({ ...where, key, op: "claim" });
    if (!got?.ok) throw new Error(got?.why === "done" ? used : got?.why === "busy" ? busy : got?.why === "unsaved" ? "Its use couldn't be recorded, so it isn't used: try again, or the GM checks the document." : `It couldn't be claimed (${got?.why ?? "no answer"}).`);
    let result;
    try { result = await work(); }
    catch (error) { await ask({ ...where, key, op: "release", token: got.token }).catch(() => null); throw error; }
    const settled = await ask({ ...where, key, op: once ? "done" : "release", token: got.token }).catch(error => ({ ok: false, why: error.message }));
    if (!settled?.ok) {
        const text = `Its use couldn't be recorded (${settled?.why ?? "no answer"}); the GM should check it.`;
        globalThis.ui?.notifications?.warn?.(text);
        await globalThis.ChatMessage?.create?.({ whisper: usersOf().filter(user => user.isGM).map(user => user.id), content: `<p>${text}</p>` })?.catch?.(() => null);
    }
    return result;
}

/** Clears a document's claim (a GM's reset): through the coordinating GM, its memory too. */
export async function clearClaim(doc, key) {
    const done = await ask({ uuid: doc.uuid ?? null, doc, key, op: "reset" });
    if (!done?.ok) throw new Error(`The claim couldn't be reset (${done?.why ?? "no answer"}).`);
}
