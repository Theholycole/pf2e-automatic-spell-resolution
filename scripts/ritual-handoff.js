// Another module's finished ritual, applied here (api.rituals): PF2e Automatic Subsystem Resolution rolls the checks and passes the final result, the casters and the DC,
// so the GM isn't asked for them again.
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];

/** What this module does with a ritual: "result" (applies each result), "note" (a success keeps its rules on the creature for their duration) or null. */
export function ritualMode(plan) {
    const { kind, note } = plan?.resolution ?? {};
    return ["ritual-degrees", "ritual-outcome"].includes(kind) ? "result" : kind === "spell-note" && note?.duration ? "note" : null;
}

/** compile(item) and execute(item, options): the runtime's. isLeadGM(): whether this client may change spell state. */
export function ritualHandoff({ compile, execute, isLeadGM }) {
    const running = new Set();
    return Object.freeze({
        version: 1,
        read: async item => ({ mode: item?.system?.ritual ? ritualMode(await compile(item)) : null }),
        // casters: the secondary casters' actor UUIDs. primarySkill: the statistic's slug. saveDC: the DC of the ritual's own saves. secret: cards and rolls to the GM only.
        // key: the caller's id for this casting; a second call waits for nothing and is refused while the first runs.
        async resolve(item, { sourceActor = item?.actor ?? null, degree, castRank = null, casters = [], primarySkill = null, saveDC = null, targets = null, secret = false, key = null } = {}) {
            const name = item?.name ?? "The ritual";
            if (!isLeadGM()) throw new Error(`${name}: only the lead GM can apply it.`);
            if (!sourceActor) throw new Error(`${name}: choose who led the ritual.`);
            if (!DEGREES.includes(degree)) throw new Error(`${name}: it has no result yet.`);
            if (!Array.isArray(casters) || casters.some(uuid => typeof uuid !== "string")) throw new Error(`${name}: the secondary casters are actor UUIDs.`);
            const job = key ?? item?.uuid;
            if (running.has(job)) throw new Error(`${name}: it's already being applied.`);
            running.add(job);
            try {
                const plan = await compile(item), mode = item?.system?.ritual ? ritualMode(plan) : null;
                if (!mode) throw new Error(`${name}: this module has nothing to apply for it.`);
                if (mode === "note" && !["criticalSuccess", "success"].includes(degree)) throw new Error(`${name}: its rules note is for a success.`);
                const dc = Number.isFinite(saveDC) && saveDC > 0 ? saveDC : null;
                const result = await execute(item, { plan, sourceActor, degree, secondaryCasters: [...new Set(casters)], gmOnly: secret === true,
                    ...(castRank == null ? {} : { castRank }), ...(primarySkill ? { primarySkill } : {}), ...(dc == null ? {} : { saveDC: dc, dc }), ...(targets ? { targets } : {}) });
                return { status: result?.status === "applied" ? "applied" : "cancelled", mode, degree, castId: result?.castInstanceId ?? null };
            } finally { running.delete(job); }
        }
    });
}
