// v2.5: the trainer and the onboarding classroom on screen (approved copy 12-01).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createRng } from '../sim/rng.js';
import { createPerson } from '../sim/people.js';
import { createGame, view } from '../sim/game.js';
import { eventText, UI_TEXT } from '../ui/text.js';
import { renderPanel, resetPanels } from '../ui/panels.js';
import { planTargets } from '../render/actors.js';
import { MAP } from '../render/map.js';
import { nowActivity } from '../sim/away.js';

const WEEK = { 0: 'early', 1: 'early', 2: 'early', 3: 'early', 4: 'early' };
const root = () => { resetPanels(); return new JSDOM('<!DOCTYPE html><div id="r"></div>').window.document.getElementById('r'); };
const render = (s, tab) => { const r = root(); renderPanel(r, view(s), tab, () => ({ ok: true })); return r; };

function trainee(s, id, days = 5) {
  const p = createPerson(createRng(id.length + 40), { id, role: 'agent', nation: 'veltora' });
  p.classroomDays = days;
  s.people.push(p);
  s.roster[id] = { ...WEEK };
  s.assignment[id] = { kind: 'classroom' };
  return p;
}

test('copy: role, task and refusal', () => {
  assert.equal(UI_TEXT.role.trainer, '트레이너');
  assert.equal(UI_TEXT.task.classroom.name, '입사 교육');
  assert.equal(UI_TEXT.refuse['in-classroom'], '입사 교육이 끝날 때까지는 다른 일을 맡길 수 없어요.');
  assert.equal(UI_TEXT.task.training.tip, '수습 중인 신입의 기술을 빠르게 올려요.');
  assert.equal(UI_TEXT.hiring.probationNote, '새 사람은 입사 교육을 받은 뒤 두 주 동안 수습이에요. 교육을 맡기면 빨리 늘어요.');
});

test('hiring tab: a trainer section while no trainer is on staff', () => {
  const s = createGame(3);
  const r = render(s, 'hiring');
  const sec = r.querySelector('.trainer-hiring');
  assert.ok(sec);
  assert.equal(sec.querySelector('h3').textContent, '트레이너 채용');
  assert.ok(sec.textContent.includes('지금은 트레이너가 없어요. 팀장이 신입 입사 교육을 대신하느라 교육이 두 배로 걸리고 코칭이 줄어요.'));
  assert.ok(sec.textContent.includes('트레이너 채용 비용 💰'));
  assert.ok(sec.querySelector('[data-action="startHiring-trainer"]'));
});

test('people tab: the classroom line (rounded up) and the no-trainer warning', () => {
  const s = createGame(3);
  const p = trainee(s, 'n1', 2.5);
  const r = render(s, 'people');
  const card = r.querySelector(`[data-person="${p.id}"]`);
  assert.ok(card.textContent.includes('입사 교육 3일 남음'));
  assert.ok([...r.querySelectorAll('.warn')].some((w) => w.textContent === '트레이너 없음 · 팀장이 입사 교육을 대신하느라 코칭이 줄었어요.'));
});

test('tasks tab: a trainee gets a note instead of a task list', () => {
  const s = createGame(3);
  const p = trainee(s, 'n1', 5);
  const r = render(s, 'tasks');
  assert.equal(r.querySelector(`select[data-person="${p.id}"][data-field="task"]`), null);
  assert.ok(r.textContent.includes(`${p.name} 씨는 입사 교육 중이에요(5일 남음). 끝나면 수습 상담사로 전화를 받아요.`));
});

test('events: the trainer candidate and the changed agent pick result', () => {
  const tc = eventText({ id: 'trainer-candidate', day: 0, data: { cand1: '가을', cand2: '나무', t1: ['꼼꼼함'], t2: [], joinDay: 42 } });
  assert.equal(tc.title, '트레이너 지원자 두 명이 왔어요');
  assert.equal(tc.choices[0].result, '가을 씨가 1년차 2월 13일에 트레이너로 들어와요. 신입 입사 교육을 맡아요.');
  const c = eventText({ id: 'candidate', day: 0, data: { cand1: '가을', cand2: '나무', joinDay: 40 } });
  assert.equal(c.choices[0].result, '가을 씨가 1년차 2월 11일에 들어와요. 입사 교육을 마치면 수습 상담사로 전화를 받아요.');
});

test('render: the trainer takes the first table spot, trainees the next, and trainees use no seat', () => {
  const s = createGame(3);
  s.day = 0;
  s.minute = 600;
  const t = createPerson(createRng(5), { id: 'tr1', role: 'trainer', nation: 'veltora' });
  s.people.push(t);
  s.roster.tr1 = { ...WEEK };
  s.assignment.tr1 = { kind: 'training' };
  const lead = s.people.find((p) => p.role === 'lead');
  s.assignment[lead.id] = { kind: 'coaching' };
  s.roster[lead.id] = { ...WEEK };
  trainee(s, 'n1');
  trainee(s, 'n2');
  // Trainees first in the list: they must not shift the agents' seats.
  s.people = [...s.people.filter((p) => p.classroomDays > 0), ...s.people.filter((p) => !(p.classroomDays > 0))];
  const v = view(s);
  // A minute when the trainer and both trainees are working (no break).
  const minute = [...Array(40).keys()].map((i) => 540 + 15 * i)
    .find((m) => ['tr1', 'n1', 'n2'].every((id) => nowActivity(v.people.find((p) => p.id === id), m) === 'task'));
  assert.ok(minute !== undefined);
  const targets = planTargets(v.people, MAP, v.office.seats, { minute });
  const table = MAP.spots.taskTable;
  const spotOf = (id) => table.findIndex((t) => t[0] === targets.get(id)?.[0] && t[1] === targets.get(id)?.[1]);
  assert.equal(spotOf('tr1'), 0, 'the trainer first');
  assert.deepEqual([spotOf('n1'), spotOf('n2')].sort(), [1, 2], 'trainees next, before the coaching lead');
  // Each agent at a seat sits at the seat of their order among non-trainee agents.
  const agents = v.people.filter((p) => p.role === 'agent' && p.classroomDays === 0);
  let seated = 0;
  agents.forEach((p, i) => {
    const t = targets.get(p.id);
    const at = MAP.spots.seats.findIndex((x) => x[0] === t[0] && x[1] === t[1]);
    if (at < 0) return;
    seated++;
    assert.equal(at, i, `${p.id} at seat ${i}`);
  });
  assert.ok(seated >= 1);
});

test('final review: a trainer\'s notice shows the trainer advice; no unapproved classroom tip', () => {
  const e = eventText({ id: 'resign-notice', day: 0, personId: 'x', data: { name: '하나', months: 2, leaveDay: 60, trainer: true } });
  assert.equal(e.advisor, '트레이너가 떠나면 팀장이 입사 교육을 대신하느라 교육이 길어지고 코칭이 줄어요. 채용 탭에서 새 트레이너를 찾아요.');
  assert.equal(UI_TEXT.task.classroom.tip, undefined);
});
