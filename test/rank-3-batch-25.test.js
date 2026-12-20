import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import test from 'node:test';

import {compileAbility} from '../src/compiler/index.js';
import {inspectSavePlan} from '../scripts/basic-save-core.js';

const base = new URL('../.cache/pf2e-test-fixtures/', import.meta.url);
const spell = async path => JSON.parse(await readFile(new URL(`spells/spells/${path}.json`, base), 'utf8'));
async function catalog() {
    const map = new Map();
    const walk = async dir => { for (const entry of await readdir(dir, {withFileTypes: true})) {
        const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
        if (entry.isDirectory()) await walk(path);
        else if (entry.name.endsWith('.json')) { const e = JSON.parse(await readFile(path, 'utf8')); const rules = e.system?.rules ?? [];
            map.set(e.name, {id: e._id, name: e.name, type: e.type, automation: {ruleKeys: [...new Set(rules.map(r => r.key))], requiresConfiguration: rules.some(r => r.key === 'ChoiceSet'), removesAfterRoll: rules.some(r => r.removeAfterRoll != null)},
                mechanics: {rules, duration: e.system?.duration ?? null, start: e.system?.start ?? null}, ...(e.system?.badge ? {badge: e.system.badge} : {})}); }
    } };
    await walk(new URL('spell-effects/', base));
    return map;
}
const effects = await catalog();
const compile = source => compileAbility(source, {nativeEffectCatalog: effects});
const withText = (source, replace) => { const copy = structuredClone(source); copy.system.description.value = replace(copy.system.description.value); return copy; };



// Rank 3, batch 25 (2026-10-02): Moonlight Ray.

test('Moonlight Ray: 5d6 silver cold; unholy targets an extra 5d6 spirit (+2d6 a rank), doubled on a critical hit; counteract along the path', async () => {
    const plan = compile(await spell('rank-3/moonlight-ray'));
    assert.equal(inspectSavePlan(plan).supported, true);
    assert.deepEqual(plan.resolution.reminders.map(reminder => [reminder.kind, reminder.target]), [['counteract-along-path', 'darkness']]);
    assert.equal(plan.resolution.outcomes.criticalSuccess.damage.multiplier, 2);
    // A critical row naming another damage type isn't read as the doubled extra damage.
    // (PF2e 8.6.1's critical row is plain "The target takes double damage." — the mutation adds the other type there; checked to change the text.)
    const original = await spell('rank-3/moonlight-ray');
    const mutated = withText(original, html => html.replace('The target takes double damage.', 'The target takes double damage as well as double fire damage.'));
    assert.notEqual(JSON.stringify(mutated), JSON.stringify(original));
    assert.equal(inspectSavePlan(compile(mutated)).supported, false);
});
