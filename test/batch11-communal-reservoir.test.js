// 2026-12-20, Astra's batch-11 review: Communal Healing heals exactly one living creature (the shared reading), and a Spell Reservoir
// spell is stored only when the weapon's record and its card's link read back.
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

const gm = { id: 'gm', active: true, isGM: true, targets: new Set() };
const users = Object.assign([gm], { get: id => (id === 'gm' ? gm : null), contents: [gm], activeGM: gm, filter: f => [gm].filter(f) });
// (Its own Foundry doubles, put back before each test: the full suite runs files in one process, and another file's doubles would
// otherwise replace these between this file's load and its tests.)
const doubles = {
  game: { user: gm, users, messages: new Map(), time: { worldTime: 0 } },
  canvas: { grid: { size: 100 }, dimensions: { distance: 5 } },
  ChatMessage: { create: async m => m, getSpeaker() {} },
  foundry: { utils: { randomID: () => 'stored1', deepClone: structuredClone, setProperty() {} } },
  CONFIG: { queries: {} }
};
const install = () => Object.assign(globalThis, doubles);
install();
beforeEach(install);
const writable = (target) => async function (data) {
  for (const [key, value] of Object.entries(data)) {
    const parts = key.split('.'); const last = parts.pop(); const at = parts.reduce((o, k) => (o[k] ??= {}), target ?? this);
    if (last.startsWith('-=')) delete at[last.slice(2)]; else at[last] = structuredClone(value);
  }
};

const { runCastingRule } = await import('../scripts/casting-rules-runtime.js');
const { runReservoirButton } = await import('../scripts/item-cast-runtime.js');

const token = (x, extra = {}) => ({ document: { x, y: 0, level: 'ground', parent: { id: 'scene' }, disposition: 1 }, actor: { uuid: 'Actor.' + x, name: 'Pat' + x, modeOfBeing: 'living', traits: new Set(), healed: 0, applyDamage: async function ({ damage }) { this.healed -= damage; }, ...extra } });
game.messages.set('cast', { actor: {}, token: token(0), item: { name: 'Heal', system: { range: { value: '30 feet' } } }, getFlag: (_, k) => (k === 'castTargets' ? ['Actor.first'] : null) });
const rule = (id) => ({ id, uuid: 'ChatMessage.' + id, flags: {}, getFlag: () => ({ rule: 'communal', rank: 3, castId: 'cast' }), update: writable() });

test('Communal Healing: two creatures targeted → refused, neither healed', async () => {
  const a = token(100), b = token(200);
  gm.targets = new Set([a, b]);
  await assert.rejects(runCastingRule(rule('two'), {}), /target just one/);
  assert.equal(a.actor.healed + b.actor.healed, 0);
});

test('Communal Healing: a construct whose mode of being is living is healed (the shared reading, once)', async () => {
  const a = token(100); a.actor.traits.add('construct');
  gm.targets = new Set([a]);
  assert.deepEqual(await runCastingRule(rule('construct'), {}), { healed: 'Pat100', amount: 3 });
  assert.equal(a.actor.healed, 3);
});

test('Communal Healing: an undead (void healing) is refused', async () => {
  const a = token(100, { modeOfBeing: 'undead' });
  gm.targets = new Set([a]);
  await assert.rejects(runCastingRule(rule('undead'), {}), /isn't a living creature/);
});

test('Spell Reservoir: a vetoed weapon record or card link stores nothing and loses no cast', async () => {
  const weapon = { id: 'weapon', name: 'Sword', uuid: 'Weapon', system: { runes: { property: ['spellStoring'] } } };
  let held = null, lost = 0;
  const actor = { uuid: 'Actor', flags: {}, items: new Map([[weapon.id, weapon]]), itemTypes: { weapon: [weapon], spellcastingEntry: [] }, getFlag: () => held, async unsetFlag() { held = null; } };
  actor.update = writable(actor);
  globalThis.fromUuid = async u => (u === 'Actor' ? actor : null);
  game.messages.get = id => (id === 'castMsg' ? { setFlag: async () => { lost++; }, update: async () => { lost++; }, getFlag: () => null, flags: {} } : null);
  const spell = { name: 'Test', rank: 1, source: { name: 'Test', type: 'spell', system: { level: { value: 1 }, traits: { value: [], traditions: ['arcane'] } } } };
  const card = () => ({ id: 'card', flags: { 'pf2e-automatic-resolution': { reservoir: { actorUuid: 'Actor', weaponId: 'weapon', castId: 'castMsg', spell } } }, async update() {} });
  actor.setFlag = async () => null;
  await assert.rejects(runReservoirButton(card(), 'store'), /couldn't be stored/);
  actor.setFlag = async (_, k, v) => { held = v; };
  await assert.rejects(runReservoirButton(card(), 'store'), /couldn't record/);
  assert.equal(held, null);
  assert.equal(lost, 0);
});
