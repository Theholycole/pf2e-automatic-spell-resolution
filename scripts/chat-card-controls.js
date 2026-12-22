import { primaryIsAttack } from "./basic-save-core.js";
export const BASIC_SAVE_PREPARE_ACTION = "pf2e-auto-prepare-basic-save";

export function claimNativeSpellSaveButton(button) {
    if (!button || button.dataset?.action !== "spell-save") return false;
    button.dataset.action = BASIC_SAVE_PREPARE_ACTION;
    button.classList.add("pf2e-auto-runtime-resolve");
    return true;
}

const COORDINATED_SAVE_ACTIONS = new Set([
    "correct-target", "cast-choice", "caster-choice", "dice-upgrade", "persistent-rider", "damage-bonus", "cast-gate", "beneficiary-effect", "condition-choice", "roll-all", "add-targets", "finalize", "roll-damage", "roll-outcome-damage", "apply"
]);

export function refreshSaveButtonAuthority(button, canCoordinate) {
    if (!COORDINATED_SAVE_ACTIONS.has(button.dataset.saveAction)) return;
    // Preserve the collector's readiness lock independently of a client's authority.
    button.dataset.saveStateDisabled ??= String(button.disabled);
    button.dataset.saveStateTitle ??= button.title ?? "";
    button.disabled = button.dataset.saveStateDisabled === "true"
        || button.dataset.runtimeBusy === "true" || !canCoordinate;
    button.title = canCoordinate ? button.dataset.saveStateTitle
        : "The active GM coordinates this cast-wide control.";
}

// The save card's buttons by who needs them: the GM sees every one; the caster (an owner of the casting actor) the cast's own — adding
// targets, finalizing (which rolls and applies the damage) and outcome damage rolls; a target's owner that target's save rolls.
export const CASTER_SAVE_ACTIONS = new Set(["add-targets", "finalize", "roll-damage", "roll-outcome-damage"]);
const TARGET_SAVE_ACTIONS = new Set(["roll-save", "hero-reroll"]);

/** "gm", "caster", "target" or "hidden" for this user and button. */
export function saveButtonRole(button, card, user) {
    const state = card?.getFlag?.("pf2e-automatic-resolution", "basicSaveState") ?? card?.flags?.["pf2e-automatic-resolution"]?.basicSaveMirror;
    // (The players' copy of a GM-only card: the GMs use the real one.)
    if (user?.isGM) return state?.mirrorOf ? "hidden" : "gm";
    if (!state) return "hidden";
    const action = button.dataset.saveAction;
    const owns = uuid => { try { const doc = uuid ? fromUuidSync(uuid) : null; return !!doc?.testUserPermission?.(user, "OWNER"); } catch (_) { return false; } };
    if (CASTER_SAVE_ACTIONS.has(action)) return owns(state.sourceActorUuid) ? "caster" : "hidden";
    if (TARGET_SAVE_ACTIONS.has(action)) {
        // (2026-12-20, Astra's Spell review 4: a spell attack's or a Strike's primary roll is the caster's — who rolls it sees it; its Hero
        // Point reroll is PF2e's own on the attack, so none here. A secondary save stays the target's.)
        const attack = primaryIsAttack(state) && button.dataset.saveStage !== "secondary";
        // (Re-review 12-22: "Roll … Again" is the GM's once a result is on the card; a player's second roll is the Hero Point button.)
        if (action === "roll-save") {
            const row = (state.targets ?? []).find(entry => entry.id === button.dataset.targetId);
            const recorded = button.dataset.saveStage === "secondary" ? row?.secondary?.degree : row?.degree;
            if (recorded != null) return "hidden";
        }
        if (attack) return action === "roll-save" && owns(state.sourceActorUuid) ? "caster" : "hidden";
        const target = (state.targets ?? []).find(entry => entry.id === button.dataset.targetId);
        return target && owns(target.actorUuid) ? "target" : "hidden";
    }
    return "hidden";
}
