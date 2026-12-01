// v2.5: the onboarding classroom. A new agent spends CLASSROOM_DAYS company
// workdays learning before nesting (probation, sim/day.js). Each workday's end
// the best-coaching trainer at work on 'training' teaches a full day; failing
// that, the best-coaching lead at work on 'coaching' teaches half a day (their
// coaching splits meanwhile, sim/interval.js); otherwise the day is lost.
// Pure state changes, no DOM.
import { workingShift } from './breaks.js';
import { isCompanyWorkday } from './calendar.js';
import { seatsOf } from './office.js';
import { neediestClient } from './economy.js';

export const CLASSROOM_DAYS = 5; // workdays, 가상 값
const PROBATION_DAYS = 10;
// Skill gained per full classroom day, per point of the teacher's coaching (가상 값).
const GAIN = { handling: 0.06, systems: 0.04 };
const MAX_SKILL = 10;
const STEP = { trainer: 1, lead: 0.5 };

export const inClassroom = (person) => (person.classroomDays ?? 0) > 0;

// Someone on staff who could ever teach: a trainer or a lead.
export const canTeach = (state) => state.people.some((p) => p.role === 'trainer' || p.role === 'lead');

// Who worked today: rostered on a shift that ran, and well and present at its
// start. sim/day.js takes it before tonight's health changes (final review).
export const workedToday = (state) => new Set(state.people
  .filter((p) => workingShift(state, p, state.day) !== undefined).map((p) => p.id));

// The teacher of `role` who worked today on `task`, best coaching first.
function teacher(state, worked, role, task) {
  return state.people
    .filter((p) => p.role === role && state.assignment[p.id]?.kind === task && worked.has(p.id))
    .sort((a, b) => b.skills.coaching - a.skills.coaching)[0];
}

// Nesting begins: probation, then the phone if a seat is free, else the
// training table until one frees (v2.4 seat waiters).
export function finishClassroom(state, person) {
  person.classroomDays = 0;
  person.probationDays = PROBATION_DAYS;
  const seated = state.people.filter((p) => p !== person && p.role === 'agent' && !p.seatWait && !inClassroom(p)).length;
  const clientId = neediestClient(state);
  if (seated < seatsOf(state) && clientId) {
    state.assignment[person.id] = { kind: 'phone', clientId };
    return;
  }
  person.seatWait = true;
  state.assignment[person.id] = { kind: 'training' };
}

// End of a company workday (Mon-Fri; never a weekend-client day).
export function teachClassroom(state, worked = workedToday(state)) {
  if (!isCompanyWorkday(state.day)) return;
  const trainees = state.people.filter(inClassroom);
  if (trainees.length === 0) return;
  if (!canTeach(state)) {
    for (const p of trainees) finishClassroom(state, p);
    return;
  }
  const trainer = teacher(state, worked, 'trainer', 'training');
  const by = trainer ?? teacher(state, worked, 'lead', 'coaching');
  if (!by) return;
  const step = trainer ? STEP.trainer : STEP.lead;
  for (const p of trainees) {
    if (!worked.has(p.id)) continue;
    const taught = Math.min(step, p.classroomDays);
    for (const [skill, per] of Object.entries(GAIN)) {
      p.skills[skill] = Math.min(MAX_SKILL, p.skills[skill] + taught * per * by.skills.coaching);
    }
    p.classroomDays -= taught;
    if (p.classroomDays <= 0) finishClassroom(state, p);
  }
}
