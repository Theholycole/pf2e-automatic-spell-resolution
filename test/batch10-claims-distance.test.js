// 2026-12-20, Astra's batch-10 review: one use across clients (claims), PF2e's 3D distance, Hone Spell's attack role.
import assert from 'node:assert/strict';
import test from 'node:test';

const gm = { id: 'gm', isGM: true, active: true };
globalThis.game = { users: Object.assign([gm], { get: id => (id === 'gm' ? gm : null), contents: [gm] }), user: gm };
globalThis.foundry = { utils: { randomID: () => Math.random().toString(36).slice(2) } };
globalThis.CONFIG = { queries: {} };

const { withClaim, clearClaim } = await import('../scripts/claims.js');
// A document whose update writes its flags (dotted paths, -= removals), like Foundry's.
const docOf = (uuid, { veto = () => false } = {}) => ({ uuid, flags: {}, async update(data) {
  for (const [key, value] of Object.entries(data)) {
    if (veto(key, value)) continue;
    const parts = key.split('.'); const last = parts.pop(); const at = parts.reduce((o, k) => (o[k] ??= {}), this);
    if (last.startsWith('-=')) delete at[last.slice(2)]; else at[last] = structuredClone(value);
  }
} });
const { tokenDocumentDistance3d } = await import('../scripts/token-distance.js');
const { primaryIsAttack } = await import('../scripts/basic-save-core.js');

test('a once-only claim: two presses at the same time — one runs; a later press is refused', async () => {
  const doc = docOf('ChatMessage.c1');
  let runs = 0;
  const press = () => withClaim(doc, 'rule', async () => { runs++; await new Promise(r => setTimeout(r, 10)); return 'ok'; });
  const results = await Promise.allSettled([press(), press()]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  await assert.rejects(press(), /already used/);
  assert.equal(runs, 1);
});

test('a lock claim is released after it runs and after a throw', async () => {
  const doc = docOf('Actor.a1');
  await assert.rejects(withClaim(doc, 'reservoir-w', async () => { throw new Error('boom'); }, { once: false }), /boom/);
  assert.equal(await withClaim(doc, 'reservoir-w', async () => 1, { once: false }), 1);
  assert.equal(await withClaim(doc, 'reservoir-w', async () => 2, { once: false }), 2);
});

test("PF2e 8.6.1's height: a Medium creature 5 feet up is 5 feet away; 15 feet up, 15 feet; 15/15/15 diagonal, 25", () => {
  const grid = { gridSize: 100, gridDistance: 5 };
  const at = (x, y, elevation) => ({ x, y, elevation, width: 1, height: 1 });
  assert.equal(tokenDocumentDistance3d(at(0, 0, 0), at(0, 0, 5), grid), 5);
  assert.equal(tokenDocumentDistance3d(at(0, 0, 0), at(0, 0, 15), grid), 15);
  assert.equal(tokenDocumentDistance3d(at(0, 0, 0), at(300, 300, 15), grid), 25);
});

test("Hone Spell turns a save's primary roll into the caster's attack", () => {
  assert.equal(primaryIsAttack({ saveStatistic: 'reflex' }), false);
  assert.equal(primaryIsAttack({ saveStatistic: 'reflex', shapeHone: { label: 'Hone Spell' } }), true);
  assert.equal(primaryIsAttack({ saveStatistic: 'strike' }), true);
});

test('batch 11: a claim that isn\'t saved isn\'t granted (the work never runs), after a reload too', async () => {
  let runs = 0;
  const doc = docOf('ChatMessage.veto', { veto: () => true });
  for (const session of ['first', 'reload']) {
    const { withClaim: claim } = await import('../scripts/claims.js?' + session);
    await assert.rejects(claim(doc, 'rule', async () => ++runs), /couldn't be recorded/);
  }
  assert.equal(runs, 0);
});

test('batch 11: a "done" that won\'t save still refuses a repeat on this GM, and the GM is told; a GM reset clears it', async () => {
  let vetoDone = true, warned = 0;
  globalThis.ui = { notifications: { warn: () => warned++ } };
  const doc = docOf('ChatMessage.done', { veto: (key, value) => vetoDone && value?.status === 'done' });
  assert.equal(await withClaim(doc, 'rule', async () => 'ran'), 'ran');
  assert.equal(warned, 1);
  await assert.rejects(withClaim(doc, 'rule', async () => 'again'), /already being used|already used/);
  vetoDone = false;
  await clearClaim(doc, 'rule');
  assert.equal(doc.flags['pf2e-automatic-resolution']?.claims?.rule, undefined);
  assert.equal(await withClaim(doc, 'rule', async () => 'after reset'), 'after reset');
  await assert.rejects(withClaim(doc, 'rule', async () => 'x'), /already used/);
});

test('batch 11: a release that won\'t clear frees it on this GM; a throw in the work releases it', async () => {
  const doc = docOf('Actor.rel', { veto: (key) => key.includes('-=') });
  await assert.rejects(withClaim(doc, 'lock', async () => { throw new Error('boom'); }, { once: false }), /boom/);
  assert.equal(await withClaim(doc, 'lock', async () => 'next', { once: false }), 'next');
});
