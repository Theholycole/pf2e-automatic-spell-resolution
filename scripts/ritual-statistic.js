/** The statistic a ritual's primary check used, by slug. A Lore the character hasn't trained isn't on the sheet: it's an untrained Intelligence check, built the same way each time. */
export function ritualStatistic(actor, slug) {
    const own = actor?.getStatistic?.(slug);
    if (own || !actor || !/^[\p{L}\p{N}-]+-lore$/u.test(String(slug ?? ""))) return own ?? null;
    // (PF2e keeps its Statistic class to itself: borrowed from a skill every creature has.)
    const Statistic = actor.getStatistic?.("society")?.constructor;
    if (!Statistic) return null;
    const label = slug.split("-").map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
    return new Statistic(actor, { slug, label, domains: ["all", "skill-check", "lore-skill-check", "int-based", "int-skill-check", `${slug}-check`],
        modifiers: [new game.pf2e.Modifier({ slug: "int", label: game.i18n.localize("PF2E.AbilityInt"), modifier: Number(actor.system?.abilities?.int?.mod) || 0, type: "ability" })], check: { type: "skill-check" } });
}
