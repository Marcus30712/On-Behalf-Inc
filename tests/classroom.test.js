// v2.5: the onboarding classroom. New agents learn from the trainer (one day
// per workday) or a coaching lead (half a day) before nesting (probation).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '../sim/rng.js';
import { createPerson } from '../sim/people.js';
import { createGame, act, view } from '../sim/game.js';
import { serialize, deserialize } from '../sim/state.js';
import { startHiring, advanceHiring, hireCandidate, seatWaiters } from '../sim/hiring.js';
import { seatsOf } from '../sim/office.js';
import { CLASSROOM_DAYS, teachClassroom, inClassroom, canTeach } from '../sim/classroom.js';

const WEEKDAYS_EARLY = { 0: 'early', 1: 'early', 2: 'early', 3: 'early', 4: 'early' };
const lowInt = (seed = 9) => { const r = createRng(seed); return { ...r, int: (a) => a }; };
const close = (a, b) => Math.abs(a - b) < 1e-9;

function addTrainer(s, coaching = 6) {
  const t = createPerson(createRng(77), { id: 'tr1', role: 'trainer', nation: 'veltora' });
  t.skills.coaching = coaching;
  s.people.push(t);
  s.roster[t.id] = { ...WEEKDAYS_EARLY };
  s.assignment[t.id] = { kind: 'training' };
  return t;
}

// A trainee already in the classroom, on the early weekday shift (day 0 is a Monday).
function addTrainee(s, days = CLASSROOM_DAYS) {
  const p = createPerson(createRng(78), { id: 'n1', role: 'agent', nation: 'veltora' });
  p.classroomDays = days;
  s.people.push(p);
  s.roster[p.id] = { ...WEEKDAYS_EARLY };
  s.assignment[p.id] = { kind: 'classroom' };
  return p;
}

const leadOf = (s) => s.people.find((p) => p.role === 'lead');

// Hire an agent through the v2.4 pipeline: someone gives notice, a search, a pick, the join date.
function hireAgent(s) {
  s.cash = 100000;
  s.leaving.push({ personId: s.people.find((p) => p.role === 'agent').id, day: 200 });
  startHiring(s);
  for (let i = 0; i < 3; i++) advanceHiring(s, lowInt());
  hireCandidate(s, 0);
  const picked = s.joining[0].person;
  s.day = s.joining[0].day;
  advanceHiring(s, lowInt());
  return picked;
}

test('a new agent joins into the classroom when someone can teach', () => {
  assert.equal(CLASSROOM_DAYS, 5);
  const s = createGame(5);
  const p = hireAgent(s);
  assert.equal(p.classroomDays, 5);
  assert.equal(p.probationDays ?? 0, 0);
  assert.deepEqual(s.assignment[p.id], { kind: 'classroom' });
  assert.equal(inClassroom(p), true);
  assert.equal(view(s).people.find((x) => x.id === p.id).classroomDays, 5);
});

test('with no trainer and no lead, a new agent goes straight to nesting (as v2.4)', () => {
  const s = createGame(5);
  s.people = s.people.filter((p) => p.role !== 'lead');
  assert.equal(canTeach(s), false);
  const p = hireAgent(s);
  assert.equal(p.classroomDays ?? 0, 0);
  assert.equal(p.probationDays, 10);
});

test('a trainer on training teaches a full day: -1 and coaching-scaled skills', () => {
  const s = createGame(5);
  s.day = 1;
  addTrainer(s, 6);
  const p = addTrainee(s);
  const { handling, systems } = p.skills;
  teachClassroom(s);
  assert.equal(p.classroomDays, 4);
  assert.ok(close(p.skills.handling, Math.min(10, handling + 0.36)));
  assert.ok(close(p.skills.systems, Math.min(10, systems + 0.24)));
});

test('a trainer moved off training leaves the day to a coaching lead: half a day, half the gain', () => {
  const s = createGame(5);
  s.day = 1;
  const t = addTrainer(s, 6);
  s.assignment[t.id] = { kind: 'phone', clientId: s.clients.find((c) => c.active).id };
  const lead = leadOf(s);
  lead.skills.coaching = 8;
  s.assignment[lead.id] = { kind: 'coaching' };
  s.roster[lead.id] = { ...WEEKDAYS_EARLY };
  const p = addTrainee(s);
  const { handling } = p.skills;
  teachClassroom(s);
  assert.equal(p.classroomDays, 4.5);
  assert.ok(close(p.skills.handling, Math.min(10, handling + 0.5 * 0.06 * 8)));
});

test('nobody teaches: a lead on research, no trainer', () => {
  const s = createGame(5);
  s.day = 1;
  s.assignment[leadOf(s).id] = { kind: 'research' };
  const p = addTrainee(s);
  teachClassroom(s);
  assert.equal(p.classroomDays, 5);
});

test('a sick trainee does not count down', () => {
  const s = createGame(5);
  s.day = 1;
  addTrainer(s);
  const p = addTrainee(s);
  p.health = { kind: 'sick', daysLeft: 2 };
  teachClassroom(s);
  assert.equal(p.classroomDays, 5);
});

test('no teaching on a Saturday, even with a weekend client open', () => {
  const s = createGame(5);
  s.day = 5; // Saturday
  addTrainer(s);
  const p = addTrainee(s);
  s.roster[p.id] = { 5: 'weekend' };
  teachClassroom(s);
  assert.equal(p.classroomDays, 5);
});

test('the last half day: clamp to 0, gain scaled, then nesting on the phone or waiting for a seat', () => {
  const s = createGame(5);
  s.day = 1;
  addTrainer(s, 6);
  const p = addTrainee(s, 0.5);
  const { handling } = p.skills;
  teachClassroom(s);
  assert.equal(p.classroomDays, 0);
  assert.ok(close(p.skills.handling, Math.min(10, handling + 0.5 * 0.36)));
  assert.equal(p.probationDays, 10);
  // 9 agents for 8 seats: no seat, so they wait at the training table.
  assert.equal(p.seatWait, true);
  assert.deepEqual(s.assignment[p.id], { kind: 'training' });
  // With a free seat they take the phone.
  const t = createGame(5);
  t.day = 1;
  t.people = t.people.filter((x) => x.id !== t.people.find((y) => y.role === 'agent').id);
  addTrainer(t, 6);
  const q = addTrainee(t, 1);
  teachClassroom(t);
  assert.equal(q.seatWait, undefined);
  assert.equal(t.assignment[q.id].kind, 'phone');
});

test('nobody left who could ever teach: the classroom ends at once (Review Focus 1)', () => {
  const s = createGame(5);
  s.day = 1;
  s.people = s.people.filter((p) => p.role !== 'lead');
  const p = addTrainee(s, 3);
  teachClassroom(s);
  assert.equal(p.classroomDays, 0);
  assert.equal(p.probationDays, 10);
});

test('trainees cannot be given other work; nobody can be given the classroom task', () => {
  const s = createGame(5);
  const p = addTrainee(s);
  const client = s.clients.find((c) => c.active).id;
  assert.deepEqual(act(s, { type: 'assign', personId: p.id, kind: 'phone', clientId: client }), { ok: false, reason: 'in-classroom' });
  assert.deepEqual(act(s, { type: 'assign', personId: p.id, kind: 'research' }), { ok: false, reason: 'in-classroom' });
  const agent = s.people.find((x) => x.role === 'agent');
  assert.deepEqual(act(s, { type: 'assign', personId: agent.id, kind: 'classroom' }), { ok: false, reason: 'bad-task' });
});

test('seats: trainees count for hiring room, not as seated for seat waiters', () => {
  const s = createGame(5);
  s.cash = 100000;
  s.people.pop(); // free a seat: 7 agents? keep it simple below
  const agents = s.people.filter((p) => p.role === 'agent');
  // Exactly seats-1 agents, plus one trainee: hiring is full.
  while (agents.length >= seatsOf(s)) s.people.splice(s.people.indexOf(agents.pop()), 1);
  addTrainee(s);
  assert.deepEqual(startHiring(s), { ok: false, reason: 'no-seat' });
  // A seat waiter takes the seat the trainee does not use.
  const w = createPerson(createRng(80), { id: 'w1', role: 'agent', nation: 'veltora' });
  w.seatWait = true;
  s.people.push(w);
  s.assignment.w1 = { kind: 'training' };
  seatWaiters(s);
  assert.equal(w.seatWait, undefined);
});

test('saves: a bad classroomDays reads as 0; an old-save joiner joins into the classroom (Review Focus 5)', () => {
  const s = createGame(5);
  const p = addTrainee(s);
  p.classroomDays = 'x';
  assert.equal(deserialize(serialize(s)).people.find((x) => x.id === p.id).classroomDays, 0);
  p.classroomDays = -1;
  assert.equal(deserialize(serialize(s)).people.find((x) => x.id === p.id).classroomDays, 0);
  const t = createGame(5);
  t.cash = 100000;
  const joiner = createPerson(createRng(81), { id: 'j1', role: 'agent', nation: 'veltora' });
  t.leaving.push({ personId: t.people.find((x) => x.role === 'agent').id, day: 200 });
  t.joining = [{ person: joiner, day: 0 }];
  const loaded = deserialize(serialize(t));
  advanceHiring(loaded, lowInt());
  assert.equal(loaded.people.find((x) => x.id === 'j1').classroomDays, 5);
});

// ---- final review fixes ------------------------------------------------------
import { endOfDay } from '../sim/day.js';
const never = { next: () => 0.99, int: (a) => a, pick: (a) => a[0], chance: () => false };

test('final review: a trainee sick all day does not count down, even if well again tonight', () => {
  const s = createGame(5);
  s.day = 1;
  s.minute = 1440;
  addTrainer(s);
  const p = addTrainee(s);
  p.health = { kind: 'sick', daysLeft: 1 };
  endOfDay(s, never);
  assert.equal(p.classroomDays, 5);
});

test('final review: a trainer sick all day does not teach; the coaching lead teaches half a day', () => {
  const s = createGame(5);
  s.day = 1;
  s.minute = 1440;
  const t = addTrainer(s);
  t.health = { kind: 'sick', daysLeft: 1 };
  const lead = leadOf(s);
  s.assignment[lead.id] = { kind: 'coaching' };
  s.roster[lead.id] = { ...WEEKDAYS_EARLY };
  const p = addTrainee(s);
  endOfDay(s, never);
  assert.equal(p.classroomDays, 4.5);
});
