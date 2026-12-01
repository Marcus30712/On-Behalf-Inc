// v2.5: the trainer role and its hiring (mirrors the v2.4 QA hire).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '../sim/rng.js';
import { createPerson, moraleOf } from '../sim/people.js';
import { defaultRoster } from '../sim/schedule.js';
import { endOfDay } from '../sim/day.js';
import { createGame, act, view, TRAINER_HIRE_COST } from '../sim/game.js';
import { serialize, deserialize } from '../sim/state.js';
import { startHiring, advanceHiring, needsTrainer } from '../sim/hiring.js';
import { resolveEvent } from '../sim/events.js';

const lowInt = (seed = 9) => { const r = createRng(seed); return { ...r, int: (a) => a }; };

test('a trainer\'s skills sit within the trainer ranges', () => {
  const ranges = { handling: [5, 8], systems: [5, 8], coaching: [5, 8], evaluation: [2, 5] };
  for (let seed = 1; seed <= 50; seed++) {
    const p = createPerson(createRng(seed), { id: 'x', role: 'trainer', nation: 'veltora' });
    for (const [k, [lo, hi]] of Object.entries(ranges)) assert.ok(p.skills[k] >= lo && p.skills[k] <= hi, `${seed} ${k} ${p.skills[k]}`);
  }
});

function hiredTrainer() {
  const s = createGame(1);
  s.cash = 100000;
  assert.equal(needsTrainer(s), true, 'no trainer at the start');
  assert.equal(view(s).needsTrainer, true);
  assert.equal(TRAINER_HIRE_COST, 2000);
  const cash = s.cash;
  assert.deepEqual(act(s, { type: 'startHiring', role: 'trainer' }), { ok: true });
  assert.equal(s.cash, cash - 2000);
  for (let i = 0; i < 4; i++) advanceHiring(s, lowInt());
  const ev = s.inbox.find((e) => e.id === 'trainer-candidate');
  assert.ok(ev, 'a trainer-candidate notice after 4 workdays');
  assert.ok(Array.isArray(ev.data.t1) && Array.isArray(ev.data.t2));
  assert.equal(ev.data.joinDay, s.hiring.joinDay);
  resolveEvent(s, s.inbox.indexOf(ev), 'pick-1');
  assert.equal(needsTrainer(s), false, 'a trainer is joining');
  s.day = s.joining[0].day;
  advanceHiring(s, lowInt());
  return s;
}

test('hiring a trainer: cost, candidates with traits, early weekday shift, training task', () => {
  const s = hiredTrainer();
  const t = s.people.find((p) => p.role === 'trainer');
  assert.ok(t);
  assert.deepEqual(s.roster[t.id], { 0: 'early', 1: 'early', 2: 'early', 3: 'early', 4: 'early' });
  assert.deepEqual(s.assignment[t.id], { kind: 'training' });
  assert.equal(t.probationDays, 0);
  assert.equal(deserialize(serialize(s)).people.find((p) => p.id === t.id).role, 'trainer');
  s.leaving.push({ personId: t.id, day: s.day + 60 });
  assert.equal(needsTrainer(s), true, 'the only trainer on notice');
  assert.equal(view(s).trainerLeaving, true);
});

test('a trainer\'s notice is two months, a choice, marked trainer', () => {
  const rng = createRng(21);
  const people = [createPerson(rng, { id: 'p0', role: 'trainer', nation: 'veltora' })];
  const s = {
    day: 4, minute: 1260, people, roster: defaultRoster(people), absences: [],
    assignment: { p0: { kind: 'training' } }, clients: [{ id: 'gureum-travel', satisfaction: 70, active: true }],
    mods: {}, progress: { coaching: 0, qa: 0, research: 0, training: 0 }, today: { clients: {} },
    spikes: [], inbox: [], history: [], leaving: [],
  };
  Object.assign(people[0], { stress: 100, fatigue: 100 });
  people[0].morale = moraleOf(people[0]);
  endOfDay(s, { next: () => 0.99, int: (a) => a, pick: (a) => a.at(-1), chance: (p) => p === 0.08 });
  const n = s.inbox.find((e) => e.id === 'resign-notice');
  assert.equal(n.data.trainer, true);
  assert.equal(n.data.months, 2);
});

test('startHiring for a trainer while one is on staff is refused like a lead or QA', () => {
  const s = hiredTrainer();
  assert.equal(startHiring(s, 'trainer').ok, false);
});
