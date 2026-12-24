// Another module's finished ritual, applied here (api.rituals): PF2e Automatic Subsystem Resolution rolls the checks and passes the final result, the casters and the DCs,
// so the GM isn't asked for them again.

const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];

/** What this module does with a ritual: "result" (applies each result), "note" (a success keeps its rules on the creature for their duration) or null. */
export function ritualMode(plan) {
    const { kind, note } = plan?.resolution ?? {};
    return ["ritual-degrees", "ritual-outcome"].includes(kind) ? "result" : kind === "spell-note" && note?.duration ? "note" : null;
}
const positive = value => Number.isFinite(value) && value > 0 ? value : null;

/** compile(item) and execute(item, options): the runtime's. leadGM(): the id of the GM whose client manages spells, the only one that can apply a ritual. */
export function ritualHandoff({ compile, execute, leadGM, isLeadGM }) {
    const running = new Set();
    return Object.freeze({
        version: 1, leadGM,
        read: async item => ({ mode: item?.system?.ritual ? ritualMode(await compile(item)) : null }),
        // casters: the secondary casters' actor UUIDs. targets: token documents. primarySkill: the statistic's slug, an untrained Lore's included. saveDC: the DC of the
        // ritual's own saves. castingDC: the primary check's DC. secret: cards and rolls to the GMs only. key: the caller's id for this casting, applied once at a time.
        // Resolves to { status }: "applied", "cancelled" (a question was closed; nothing changed) or "partial" (it stopped after something changed, with the reason).
        // Throws only when nothing has changed.
        async resolve(item, { sourceActor = item?.actor ?? null, degree, castRank = null, casters = [], primarySkill = null, saveDC = null, castingDC = null, targets = null, secret = false, key = null } = {}) {
            const name = item?.name ?? "The ritual";
            if (!isLeadGM()) throw new Error(`${name}: only the lead GM can apply it.`);
            if (!sourceActor) throw new Error(`${name}: choose who led the ritual.`);
            if (!DEGREES.includes(degree)) throw new Error(`${name}: it has no result yet.`);
            if (!Array.isArray(casters) || casters.some(uuid => typeof uuid !== "string")) throw new Error(`${name}: the secondary casters are actor UUIDs.`);
            const job = key ?? item?.uuid;
            if (running.has(job)) throw new Error(`${name}: it's already being applied.`);
            running.add(job);
            let wrote = false;
            try {
                const plan = await compile(item), mode = item?.system?.ritual ? ritualMode(plan) : null;
                if (!mode) throw new Error(`${name}: this module has nothing to apply for it.`);
                if (mode === "note" && !["criticalSuccess", "success"].includes(degree)) throw new Error(`${name}: its rules note is for a success.`);
                const aimed = [...(targets ?? globalThis.game?.user?.targets ?? [])].map(target => target?.document ?? target), dc = positive(saveDC), casting = positive(castingDC);
                // (The lead may have changed while the ritual was read. The runtime refuses the same way, before it does anything.)
                if (!isLeadGM()) throw new Error(`${name}: only the lead GM can apply it.`);
                let result;
                try {
                    result = await execute(item, { plan, sourceActor, degree, secondaryCasters: [...new Set(casters)], targets: aimed, gmOnly: secret === true, handoff: true, onWrite: () => { wrote = true; },
                        ...(castRank == null ? {} : { castRank }), ...(primarySkill ? { primarySkill } : {}), ...(dc == null ? {} : { saveDC: dc, dc }), ...(casting == null ? {} : { castingDC: casting }) });
                } catch (error) {
                    if (!wrote) throw error;
                    console.error("pf2e-automatic-resolution | A ritual stopped partway.", error);
                    return { status: "partial", mode, degree, reason: error instanceof TypeError ? `${name}: it stopped partway.` : error.message };
                }
                if (result?.status !== "applied") return wrote ? { status: "partial", mode, degree, reason: `${name}: a question was closed partway.` } : { status: "cancelled", mode, degree };
                return { status: "applied", mode, degree, castId: result.castInstanceId ?? null };
            } finally { running.delete(job); }
        }
    });
}
