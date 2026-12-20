// 2026-12-20, Astra's batch-12 review: a Spell Reservoir store whose card link and rollback both fail leaves the spell quarantined (never
// released, the GM clears it); a failed GM reset keeps a claim's guard; the players' copy of a save card is a projection.
import assert from 'node:assert/strict';
import test from 'node:test';

const gm = { id: 'gm', active: true, isGM: true, targets: new Set() };
const users = Object.assign([gm], { get: id => (id === 'gm' ? gm : null), contents: [gm], activeGM: gm, filter: f => [gm].filter(f) });
const posted = [];
globalThis.game = { user: gm, users, messages: new Map(), time: { worldTime: 0 } };
globalThis.canvas = { grid: { size: 100 }, dimensions: { distance: 5 }, tokens: { setTargets() {} } };
globalThis.ChatMessage = { create: async m => { posted.push(m); return m; }, getSpeaker() {} };
globalThis.foundry = { utils: { randomID: () => 'new', deepClone: structuredClone, setProperty() {} } };
globalThis.CONFIG = { queries: {} };

const { runReservoirButton } = await import('../scripts/item-cast-runtime.js');
const { settleClaim } = await import('../scripts/claims.js');
const { MIRROR_FIELDS, mirrorRow } = await import('../scripts/basic-save-runtime.js');
const { MODULE_ID: id } = await import('../scripts/runtime-utils.js');

test('Spell Reservoir: card link and rollback both vetoed → quarantined; release refused; a GM Safe Release clears it', async () => {
  const weapon = { id: 'weapon', name: 'Sword', uuid: 'Weapon', system: { runes: { property: ['spellStoring'] } } };
  const flags = {};
  const at = path => path.split('.').reduce((o, k) => o?.[k], flags);
  const actor = {
    uuid: 'Actor', name: 'Wielder', flags: { [id]: flags }, items: new Map([[weapon.id, weapon]]),
    getFlag: (_, path) => at(path) ?? null,
    async setFlag(_, path, value) { const parts = path.split('.'); const last = parts.pop(); const o = parts.reduce((p, k) => (p[k] ??= {}), flags); o[last] = structuredClone(value); },
    async unsetFlag() { return null; },
    // (Its claim writes saved, as Foundry's; the reservoir's removal is unsetFlag's, vetoed above.)
    async update(data) { for (const [key, value] of Object.entries(data)) { const parts = key.split('.'); const last = parts.pop(); const o = parts.reduce((p, k) => (p[k] ??= {}), this); if (last.startsWith('-=')) delete o[last.slice(2)]; else o[last] = structuredClone(value); } }
  };
  globalThis.fromUuid = async uuid => (uuid === 'Actor' ? actor : null);
  const message = { id: 'card', flags: { [id]: { reservoir: { actorUuid: 'Actor', weaponId: 'weapon', spell: { name: 'Test', rank: 1, source: { name: 'Test', system: { traits: { value: [] } } } } } } }, async update() { return null; } };
  await assert.rejects(runReservoirButton(message, 'store'), /held there unusable until the GM clears it/);
  assert.equal(at('spellReservoir.weapon.storedId'), 'new');
  assert.equal(at('spellReservoir.weapon.quarantined'), true);
  assert.ok(posted.some(m => /couldn't be recorded or taken back out/.test(m.content ?? '')), 'the GM is told');
  const release = { id: 'rel', flags: { [id]: { reservoir: { actorUuid: 'Actor', weaponId: 'weapon', targetUuid: 'Victim', storedId: 'new' } } }, async update() {} };
  globalThis.fromUuid = async uuid => (uuid === 'Actor' ? actor : uuid === 'Victim' ? { id: 'Victim' } : null);
  await assert.rejects(runReservoirButton(release, 'release'), /can't be released/);
  // (Batch 13: the GM's warning carries a recovery button bound to the orphan's id; a stale one refuses, the right one clears it.)
  const warning = posted.find(m => m.flags?.[id]?.reservoir?.orphanId);
  assert.ok(warning && /data-pf2e-auto-reservoir="clear-orphan"/.test(warning.content), 'a recovery button');
  const stale = { id: 'w0', flags: { [id]: { reservoir: { ...warning.flags[id].reservoir, orphanId: 'older' } } }, async update() {} };
  await assert.rejects(runReservoirButton(stale, 'clear-orphan'), /no longer holds that orphaned spell/);
  assert.equal(at('spellReservoir.weapon.storedId'), 'new');
  actor.unsetFlag = async (_, path) => { const parts = path.split('.'); const last = parts.pop(); delete parts.reduce((o, k) => o?.[k], flags)[last]; };
  const result = await runReservoirButton({ id: 'w1', flags: warning.flags, async update() {} }, 'clear-orphan');
  assert.deepEqual(result, { cleared: 'Test' });
  assert.equal(at('spellReservoir.weapon'), undefined);
});

test('a GM reset that fails to save keeps the claim refused, even after it would have gone stale; a saved reset frees it', async () => {
  let vetoReset = true;
  const doc = { uuid: 'probe', flags: {}, async update(data) {
    for (const [key, value] of Object.entries(data)) {
      if (value?.status === 'done' || (vetoReset && key.includes('-='))) continue;
      const parts = key.split('.'); const last = parts.pop(); const o = parts.reduce((p, k) => (p[k] ??= {}), this);
      if (last.startsWith('-=')) delete o[last.slice(2)]; else o[last] = structuredClone(value);
    }
  } };
  const op = (name, token) => settleClaim({ op: name, token, key: 'one', doc }, 'gm');
  const { token } = await op('claim');
  assert.deepEqual(await op('done', token), { ok: false, why: 'unsaved' });
  assert.deepEqual(await op('reset'), { ok: false, why: 'unsaved' });
  const now = Date.now; const t = now(); Date.now = () => t + 610000;
  try {
    assert.equal((await op('claim')).ok, false, 'still refused');
    vetoReset = false;
    assert.deepEqual(await op('reset'), { ok: true });
    assert.equal((await op('claim')).ok, true, 'a saved reset frees it');
  } finally { Date.now = now; }
});

test("the players' copy of a save card: a fixed list of fields, no GM review state", () => {
  assert.ok(MIRROR_FIELDS.includes('targets') === false && MIRROR_FIELDS.includes('spellName') && MIRROR_FIELDS.includes('castId'));
  for (const secret of ['reviewRequired', 'reviewReason', 'mirrorId', 'lifecycle', 'gmNotes']) assert.ok(!MIRROR_FIELDS.includes(secret), secret);
});

test("the players' copy: each row and its secondary projected — no totals, no GM-only fields", () => {
  const row = mirrorRow({ id: 'hero', name: 'Hero', degree: 'failure', saveTotal: 12345, saveNatural: 7, privateSentinel: 'S', reviewRequired: true, hpBefore: 30, secondary: { followUpId: 'f', degree: 'success', saveTotal: 999, reviewRequired: true } });
  assert.deepEqual(row, { id: 'hero', name: 'Hero', degree: 'failure', secondary: { followUpId: 'f', degree: 'success' } });
});

test("the players' copy keeps an answered GM question's value (not who answered)", () => {
  const row = mirrorRow({ id: 'hero', name: 'Hero', attackAdjustment: { status: 'answered', value: 2, label: '+2', userId: 'gm' } });
  assert.deepEqual(row.attackAdjustment, { status: 'answered', value: 2, label: '+2' });
  for (const key of ['cardSaveModifier', 'traitSaveBonus', 'traits', 'shapeRiders']) assert.ok(MIRROR_FIELDS.includes(key), key);
});
