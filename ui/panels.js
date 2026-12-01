// The seven bottom-tab panels and the person card. Each render rebuilds the
// root it is given from the view; buttons call onAct(action) -> { ok, reason }.
// A refusal is shown inside the panel; it stays while the clock stands still
// and clears once time passes or any action succeeds. After an ok action the
// caller re-renders with a fresh view. resetPanels() clears the panels' own
// state (open card, notices, pending phone picks, an open expansion question)
// for a new or loaded game.
import { HIRE_COST, LEAD_HIRE_COST, QA_HIRE_COST, TRAINER_HIRE_COST, SHIFTS, OFFICE_LEVELS, planningOf } from '../sim/game.js';
import { nowActivity, answeringAt } from '../sim/away.js';
import { RESEARCH } from '../world/research.js';
import { TRAITS } from '../world/traits.js';
import { NATIONS } from '../world/nations.js';
import { CLIENTS } from '../world/clients.js';
import { PLANET } from '../world/planet.js';
import { dateOf } from '../sim/calendar.js';
import { UI_TEXT, fill } from './text.js';
import { formatDate, formatTime, formatMoney, formatDecimal, formatPct, formatSec, formatTarget, hasChannels, channelLabel } from './format.js';
import { builder } from './dom.js';

export const TABS = ['people', 'roster', 'breaks', 'tasks', 'research', 'hiring', 'clients', 'calendar'];

const WEEKDAYS = 5; // Monday to Friday; Saturday and Sunday too with a weekend client
const WEEK = 7;
const CYCLE = { early: 'late', late: 'off', off: 'early' };
const WEEKEND_CYCLE = { weekend: 'off', off: 'weekend' };
const SIX_DAYS = 6; // sim/interval.js: six rostered days or more tire faster
const TASK_KINDS = ['phone', 'coaching', 'qa', 'research', 'training'];
const SKILLS = ['handling', 'systems', 'coaching', 'evaluation', 'planning'];
const HIGH = 70; // fatigue / stress danger zone
const LOW = 30; // morale danger zone

let selected = null; // person id whose card is open in the people panel
let notices = {}; // tab -> { text, day, minute } of the refusal
let pendingPhone = new Set(); // people picked 'phone' in tasks, waiting for a client
let confirming = false; // the hiring tab asks before an expansion starts
let lastTab = null; // the tab last rendered: another tab closes the question

// Opens a person's card the next time the people panel renders (null closes it).
export function selectPerson(id) {
  selected = id ?? null;
}

export function resetPanels() {
  selected = null;
  notices = {};
  pendingPhone = new Set();
  confirming = false;
  lastTab = null;
}

// The open tab changed or closed (ui/main.js): an open question is dropped.
export function closePanel() {
  confirming = false;
  lastTab = null;
}

// The tab's refusal text if the clock has not moved since it was given.
function noticeFor(tab, v) {
  const n = notices[tab];
  if (n && (n.day !== v.day || n.minute !== v.minute)) delete notices[tab];
  return notices[tab]?.text ?? '';
}

// An expansion's refusals use the office copy first (its no-cash names the
// build cost, not the hiring cost); v gives that cost.
export function refusalText(reason, action, v) {
  const office = action?.type === 'startExpansion';
  const own = office ? UI_TEXT.refuse.office[reason] : undefined;
  const t = [own, UI_TEXT.refuse[reason]].find((x) => typeof x === 'string') ?? UI_TEXT.refuse.default;
  const cost = office ? v?.office?.next?.cost : HIRE_COST;
  return fill(t, { cost: cost === undefined ? undefined : formatMoney(cost) }) || UI_TEXT.refuse.default;
}

const nationName = (id) => NATIONS.find((n) => n.id === id)?.name ?? '';
const clientName = (v, id) => v.clients.find((c) => c.id === id)?.name ?? CLIENTS.find((c) => c.id === id)?.name ?? '';
// v1.3: the channel of a client in the view ('phone' for older views).
const channelOf = (v, id) => v.clients.find((c) => c.id === id)?.channel ?? 'phone';
// A client's name in a list, with its channel once there is more than phone.
const clientChoice = (v, c) => (hasChannels(v) ? `${c.name} · ${UI_TEXT.channel[c.channel ?? 'phone']}` : c.name);
const roleText = (p) => [UI_TEXT.role[p.role] ?? p.role,
  p.classroomDays > 0 ? fill(UI_TEXT.people.classroom, { n: Math.ceil(p.classroomDays) }) : null, // v2.5
  p.probationDays > 0 ? fill(UI_TEXT.role.probation, { n: p.probationDays }) : null].filter(Boolean).join(' · ');

// options.onClose: shows a close button that calls it.
export function renderPanel(root, v, tab, onAct, { onClose, minuteNow } = {}) {
  if (tab !== lastTab) closePanel();
  lastTab = tab;
  const h = builder(root.ownerDocument);
  const notice = h('p', { class: 'notice', role: 'status' }, noticeFor(tab, v));
  const ctx = {
    h, v,
    // v1.8.1: a number or a function (read on every render, ctx.rerender too).
    minuteNow: (() => { const m = typeof minuteNow === 'function' ? minuteNow() : minuteNow; return Number.isFinite(m) ? m : v.minute; })(),
    rerender: () => renderPanel(root, v, tab, onAct, { onClose, minuteNow }),
    // Focuses the first match of the selectors, in order (after a rerender).
    focus: (...sels) => sels.map((sel) => root.querySelector(sel)).find(Boolean)?.focus?.(),
    run(action) {
      const r = onAct(action);
      if (r?.ok) notices = {};
      else notices[tab] = { text: refusalText(r?.reason, action, v), day: v.day, minute: v.minute };
      notice.textContent = notices[tab]?.text ?? '';
      return r;
    },
  };
  const body = (BODIES[tab] ?? BODIES.people)(ctx);
  const close = onClose && h('button', { type: 'button', class: 'panel-close', onclick: onClose }, UI_TEXT.common.close);
  root.replaceChildren(h('section', { class: `panel panel-${tab}`, 'data-tab': tab }, close, body, notice));
}

// A label after other text in a cell: a space, then the label (nothing without one).
const withSpace = (label) => label && [' ', label];
const withSep = (label) => label && [' · ', label];

const title = (h, text, help) => [h('h2', {}, text), help && h('p', { class: 'help' }, help)];

const bar = (h, key, value) => {
  const danger = key === 'morale' ? value <= LOW : value >= HIGH;
  const flag = danger ? UI_TEXT.bar[key === 'morale' ? 'low' : 'high'].name : null;
  return h('div', { class: danger ? 'bar danger' : 'bar', title: UI_TEXT.bar[key].tip },
    h('span', { class: 'bar-name' }, UI_TEXT.bar[key].name),
    h('meter', { min: 0, max: 100, value: Math.round(value) }),
    h('span', { class: 'bar-value' }, formatDecimal(value)),
    flag && h('span', { class: 'warn' }, flag));
};

function healthText(p) {
  if (p.shiftToday === 'absent') return UI_TEXT.health.absent.left;
  const t = UI_TEXT.health[p.health?.kind] ?? UI_TEXT.health.well;
  return p.health?.kind === 'well' ? t.name : fill(t.left, { days: p.health.daysLeft });
}

// 'off' before today's shift has begun reads as the shift, not as gone home.
// v1.8: `minute` is the clock's minute now; within a break interval the text
// follows the break's own minutes, as the sprite does (sim/away.js).
function activityText(v, p, minute = v.minute) {
  const now = nowActivity(p, minute);
  if (p.shiftToday === 'absent') return UI_TEXT.health.absent.name;
  if (p.health?.kind && p.health.kind !== 'well' && UI_TEXT.health[p.health.kind]) return UI_TEXT.health[p.health.kind].name;
  const shift = SHIFTS[p.shiftToday];
  // An agent answering chat or email is not 전화 중: the channel says what they
  // do, by the client answered now (a covered client's, not their own).
  const channel = now === 'phone' && p.task?.kind === 'phone' ? channelOf(v, answeringAt(p, minute) ?? p.task.clientId) : 'phone';
  if (channel !== 'phone') return UI_TEXT.channel[channel];
  if (now === 'off' && shift && v.minute < shift.start) return UI_TEXT.shift[p.shiftToday].full;
  return UI_TEXT.activity[now] ?? '';
}

function taskText(v, task) {
  if (!task) return UI_TEXT.activity.idle;
  const name = UI_TEXT.task[task.kind]?.name ?? task.kind;
  if (task.kind !== 'phone') return name;
  const channel = channelOf(v, task.clientId);
  return [name, clientName(v, task.clientId), channel !== 'phone' && UI_TEXT.channel[channel]].filter(Boolean).join(' · ');
}

// "{client} 돕는 중" while the person, on the phone now, answers an open client
// because their own (still active) client is closed; otherwise null.
function coveringLabel(h, v, p) {
  if (p.activity !== 'phone' || p.task?.kind !== 'phone' || !p.answering || p.answering === p.task.clientId) return null;
  if (!v.clients.some((c) => c.id === p.task.clientId && c.active)) return null;
  const client = clientName(v, p.answering);
  return h('span', { class: 'covering', title: fill(UI_TEXT.tasks.coveringTip, { client }) }, fill(UI_TEXT.tasks.covering, { client }));
}

// v1.6: today's three breaks (view.people[].breaks, minutes since midnight),
// or the day-off line when the person does not work today.
function breaksText(p) {
  const b = p.breaks;
  if (!b) return UI_TEXT.card.breaksNone;
  return fill(UI_TEXT.card.breaksLine, { am: formatTime(b.am), lunch: formatTime(b.lunch), pm: formatTime(b.pm) });
}

function personCard({ h, v, rerender }) {
  const back = h('button', { type: 'button', class: 'back', onclick: () => { selected = null; rerender(); } }, UI_TEXT.common.back);
  const p = v.people.find((x) => x.id === selected);
  if (!p) return h('article', { class: 'card' }, back, h('p', {}, UI_TEXT.people.leftNote));
  const C = UI_TEXT.card;
  const traits = p.traits.map((id) => TRAITS.find((t) => t.id === id)).filter(Boolean)
    .map((t) => h('li', {}, h('strong', {}, t.name), ' ', t.blurb));
  // v1.6 스케줄링 is not stored on most people: planningOf derives it. Shown
  // with 2 decimals (display rule), so float steps never show (6.00, 6.30).
  const skillValue = (k) => formatDecimal(k === 'planning' ? planningOf(p) : p.skills?.[k] ?? 0);
  const skills = SKILLS.map((k) => h('li', { title: UI_TEXT.skill[k].tip }, `${UI_TEXT.skill[k].name} ${skillValue(k)}`));
  const holidays = (p.holidays ?? []).map((x) => {
    const n = x.startDay - v.day;
    return h('li', {}, fill(n <= 0 ? C.holidayToday : C.holidayItem, { holiday: x.name, n, days: x.length }));
  });
  const shift = UI_TEXT.shift[p.shiftToday]?.full ?? UI_TEXT.health[p.shiftToday]?.name ?? '';
  return h('article', { class: 'card', 'data-card': p.id },
    back,
    h('h3', {}, p.name, ' ', h('small', {}, roleText(p))),
    h('dl', {},
      h('dt', {}, C.nation), h('dd', {}, nationName(p.nation)),
      h('dt', {}, C.health), h('dd', {}, healthText(p)),
      h('dt', {}, C.shiftToday), h('dd', {}, shift),
      h('dt', {}, C.breaksToday), h('dd', {}, breaksText(p)),
      h('dt', {}, C.task), h('dd', {}, taskText(v, p.task), withSep(coveringLabel(h, v, p)))),
    h('h4', {}, C.traits), h('ul', { class: 'traits' }, traits),
    h('h4', {}, C.skills), h('ul', { class: 'skills' }, skills),
    h('h4', {}, C.condition), bar(h, 'fatigue', p.fatigue), bar(h, 'stress', p.stress), bar(h, 'morale', p.morale),
    h('h4', {}, C.holidays),
    holidays.length > 0 ? h('ul', { class: 'holidays' }, holidays) : h('p', {}, C.noHolidays));
}

function peoplePanel(ctx) {
  const { h, v, rerender, minuteNow } = ctx;
  if (selected !== null) return personCard(ctx);
  const P = UI_TEXT.people;
  if (v.people.length === 0) return [title(h, P.title), h('p', {}, P.empty)];
  const noLead = !v.people.some((p) => p.role === 'lead') && h('p', { class: 'warn' }, P.noLead);
  // v2.4: with no QA, a lead on coaching covers half (sim/interval.js); otherwise checks stop.
  const covered = leadCovers(v);
  const noQa = !v.people.some((p) => p.role === 'qa') && h('p', { class: 'warn' }, covered ? P.noQa : P.noQaStopped);
  // v2.5: a trainee with no trainer on staff: the lead teaches (sim/classroom.js).
  const noTrainer = v.people.some((p) => p.classroomDays > 0) && !v.people.some((p) => p.role === 'trainer')
    && h('p', { class: 'warn' }, P.noTrainer);
  const cards = v.people.map((p) => h('button', {
    type: 'button', class: 'person', 'data-person': p.id, title: P.open,
    onclick: () => { selected = p.id; rerender(); },
  },
  h('strong', {}, p.name),
  h('span', {}, roleText(p)),
  h('span', {}, activityText(v, p, minuteNow)),
  h('span', {}, healthText(p))));
  return [title(h, P.title, fill(P.count, { n: v.people.length })), noLead, noQa, noTrainer, h('div', { class: 'person-list' }, cards)];
}

const shiftRunsOn = (shift, w) => !!SHIFTS[shift]?.days.includes(w);

// Days in the person's week on a shift that runs that day while the center
// opens (as sim/schedule.js rosteredDays counts them).
function workedDays(v, p) {
  return (p.week ?? []).filter((shift, w) => shiftRunsOn(shift, w) && (w < WEEKDAYS || v.flags?.weekend)).length;
}

function rosterPanel({ h, v, run }) {
  const R = UI_TEXT.roster;
  if (v.people.length === 0) return [title(h, R.title), h('p', {}, R.empty)];
  const today = v.date.weekday;
  const weekend = !!v.flags?.weekend;
  const days = weekend ? WEEK : WEEKDAYS;
  const sixAny = v.people.some((p) => workedDays(v, p) >= SIX_DAYS);
  const head = h('tr', {}, h('th', {}, R.colName), PLANET.weekdays.slice(0, days).map((d, w) =>
    h('th', { class: w === today ? 'today' : null, title: w === today ? R.todayMark : null }, d)),
    sixAny && h('th', { class: 'warn' }, R.colSixDays));
  const rows = v.people.map((p) => {
    const worked = workedDays(v, p);
    const six = worked >= SIX_DAYS;
    const cells = (p.week ?? []).slice(0, days).map((shift, w) => h('td', {},
      h('button', {
        type: 'button', class: `shift shift-${shift}`, 'data-person': p.id, 'data-weekday': w,
        title: UI_TEXT.shift[shift]?.full,
        onclick: () => run({
          type: 'setRoster', personId: p.id, weekday: w,
          shift: w >= WEEKDAYS ? WEEKEND_CYCLE[shift] ?? 'weekend' : CYCLE[shift] ?? 'early',
        }),
      }, UI_TEXT.shift[shift]?.short ?? shift)));
    return h('tr', { 'data-person': p.id, class: six ? 'six-days' : null },
      h('th', { scope: 'row' }, p.name,
        six && h('small', { class: 'warn six-days-mark', title: R.sixDays }, ' ', fill(R.sixDaysShort, { n: worked }))),
      cells,
      sixAny && h('td', { class: six ? 'warn six-days-note' : null }, six ? R.sixDays : null));
  });
  const count = (w) => v.people.filter((p) => p.week?.[w] === 'weekend').length;
  const foot = weekend && h('tfoot', {}, h('tr', {}, h('th', {}),
    PLANET.weekdays.slice(0, WEEKDAYS).map(() => h('td', {})),
    [WEEKDAYS, WEEKDAYS + 1].map((w) => h('td', { 'data-weekend-count': w }, fill(R.weekendCount, { n: count(w) }))),
    sixAny && h('td', {})));
  return [title(h, R.title, R.help),
    weekend && h('p', { class: 'help' }, R.weekendHelp),
    h('p', { class: 'help' }, R.hours),
    h('table', { class: 'roster' }, h('thead', {}, head), h('tbody', {}, rows), foot)];
}

function tasksPanel({ h, v, run, rerender }) {
  const T = UI_TEXT.tasks;
  if (v.people.length === 0) return [title(h, T.title), h('p', {}, T.empty)];
  const active = v.clients.filter((c) => c.active);
  const onPhone = v.people.filter((p) => p.task?.kind === 'phone');
  // Seats are for agents (sim/hiring.js); a lead or QA on the phone uses their own desk.
  const seated = onPhone.filter((p) => p.role === 'agent').length;
  // Now: people on the phone count under the client they answer, the others
  // under their assigned client (view.people[].answering).
  const byClient = active.map((c) => fill(T.byClient, { client: c.name, n: onPhone.filter((p) => p.answering === c.id).length }));
  const rows = v.people.map((p) => {
    const phone = p.task?.kind === 'phone' || pendingPhone.has(p.id);
    const kind = pendingPhone.has(p.id) ? 'phone' : p.task?.kind ?? '';
    const taskSelect = h('select', {
      'data-person': p.id, 'data-field': 'task',
      onchange: (e) => {
        const k = e.target.value;
        if (k === 'phone') { pendingPhone.add(p.id); rerender(); return; }
        pendingPhone.delete(p.id);
        run({ type: 'assign', personId: p.id, kind: k });
      },
    },
    !kind && h('option', { value: '', selected: true, disabled: true }, UI_TEXT.activity.idle),
    TASK_KINDS.filter((k) => (k !== 'qa' || p.role !== 'agent') && (k !== 'phone' || !p.seatWait)).map((k) => h('option', { value: k, selected: k === kind, title: UI_TEXT.task[k].tip }, UI_TEXT.task[k].name)));
    const current = p.task?.kind === 'phone' && !pendingPhone.has(p.id) ? p.task.clientId : '';
    const ended = current && !active.some((c) => c.id === current);
    const clientSelect = phone && h('select', {
      'data-person': p.id, 'data-field': 'client',
      onchange: (e) => {
        const r = run({ type: 'assign', personId: p.id, kind: 'phone', clientId: e.target.value });
        if (r?.ok) pendingPhone.delete(p.id);
      },
    },
    (!current || ended) && h('option', { value: current, selected: true, disabled: true }, ended ? clientName(v, current) : T.pickClient),
    active.map((c) => h('option', { value: c.id, selected: c.id === current }, clientChoice(v, c))));
    return h('tr', {},
      h('th', { scope: 'row' }, p.name),
      h('td', {}, roleText(p)),
      h('td', {}, p.classroomDays > 0 ? UI_TEXT.task.classroom.name : taskSelect), // v2.5: no choice in the classroom
      h('td', {}, clientSelect || '', ended && h('span', { class: 'warn' }, ` ${T.clientEnded}`),
        !pendingPhone.has(p.id) && withSpace(coveringLabel(h, v, p))));
  });
  return [title(h, T.title, T.help),
    h('p', { class: 'seats' }, fill(T.seatsOf, { n: seated, seats: v.office.seats }), byClient.length > 0 && ` · ${byClient.join(' · ')}`),
    h('table', { class: 'tasks' },
      h('thead', {}, h('tr', {}, [T.colName, T.colRole, T.colTask, T.colClient].map((c) => h('th', {}, c)))),
      h('tbody', {}, rows)),
    // v2.4: new agents beyond the seats (handover) train until one frees.
    v.people.filter((p) => p.seatWait).map((p) => h('p', { class: 'help seat-wait' }, fill(T.seatWait, { name: p.name }))),
    // v2.5: trainees in the onboarding classroom.
    v.people.filter((p) => p.classroomDays > 0).map((p) => h('p', { class: 'help classroom' }, fill(T.classroom, { name: p.name, n: Math.ceil(p.classroomDays) })))];
}

function researchPanel({ h, v, run }) {
  const R = UI_TEXT.research;
  const r = v.research;
  const assigned = v.people.filter((p) => p.task?.kind === 'research').length;
  const busy = r.current || r.build;
  const items = RESEARCH.map((def) => {
    let state;
    if (r.done.includes(def.id)) state = h('span', { class: 'done' }, R.done);
    else if (r.build?.researchId === def.id) state = h('span', {}, fill(R.building, { hours: Math.ceil(r.build.minutesLeft / 60) }));
    else if (r.current === def.id) {
      state = h('span', {}, R.current, ' ',
        h('progress', { max: def.cost, value: Math.min(r.points, def.cost) }), ' ',
        fill(R.progress, { n: Math.floor(r.points), cost: def.cost }));
    } else {
      state = h('button', {
        type: 'button', 'data-action': 'startResearch', 'data-id': def.id,
        onclick: () => run({ type: 'startResearch', researchId: def.id }),
      }, R.start);
    }
    return h('li', { class: 'research', 'data-research': def.id },
      h('strong', {}, def.name), h('p', {}, def.blurb),
      h('span', { class: 'cost' }, fill(R.cost, { n: def.cost })), ' ', state);
  });
  return [title(h, R.title, R.help),
    h('p', {}, fill(R.assigned, { n: assigned })),
    assigned === 0 && h('p', { class: 'warn' }, R.nobody),
    busy && h('p', { class: 'help' }, R.oneAtATime),
    r.done.length === RESEARCH.length && h('p', {}, R.allDone),
    h('ul', { class: 'research-list' }, items)];
}

// One expansion stage (OFFICE_LEVELS index 1, 2): done, building, the next
// one to start (with its numbers and button), or locked behind the one before.
function officeStage(ctx, level) {
  const { h, v, run, rerender, focus } = ctx;
  const O = UI_TEXT.office;
  const o = v.office;
  const card = `[data-stage="${level}"]`;
  const focusBack = () => focus('button[data-action="startExpansion"]', card);
  const def = OFFICE_LEVELS[level];
  const name = O.stages[level]?.name;
  let body;
  if (level <= o.level) body = h('p', { class: 'done' }, O.done);
  else if (o.build?.level === level) body = h('p', {}, fill(O.building, { days: o.build.workdaysLeft }));
  else if (level === o.level + 1 && !o.build) {
    const next = o.next ?? def;
    const cost = formatMoney(next.cost);
    // The question takes focus (네) and gives it back to 공사 시작, or to the
    // card once the build has started. An ok 네 only drops the question: the
    // caller redraws from a fresh view (a rerender here would show the stale
    // start button).
    const yes = () => {
      confirming = false;
      if (run({ type: 'startExpansion' })?.ok) { ask.remove(); focus(card); return; }
      rerender();
      focusBack();
    };
    const no = () => { confirming = false; rerender(); focusBack(); };
    const open = () => { confirming = true; rerender(); focus('button[data-action="confirmExpansion"]'); };
    const ask = confirming
      ? h('div', { class: 'confirm', role: 'alertdialog', 'aria-label': fill(O.confirmTitle, { stage: name }) },
        h('strong', {}, fill(O.confirmTitle, { stage: name })),
        h('p', {}, fill(O.confirmText, { cost })),
        h('button', { type: 'button', 'data-action': 'confirmExpansion', onclick: yes }, UI_TEXT.common.yes), ' ',
        h('button', { type: 'button', 'data-action': 'cancelExpansion', onclick: no }, UI_TEXT.common.no))
      : h('button', { type: 'button', 'data-action': 'startExpansion', onclick: open }, O.start);
    body = [h('ul', { class: 'office-numbers' },
      h('li', {}, fill(O.cost, { cost })),
      h('li', {}, fill(O.buildTime, { days: next.buildWorkdays })),
      h('li', {}, fill(O.rent, { rent: formatMoney(next.rent) })),
      h('li', {}, fill(O.seatsAfter, { seats: def.seats }))), ask];
  } else body = h('p', { class: 'help' }, O.locked);
  return h('li', { class: 'office-stage', 'data-stage': level, tabindex: -1 },
    h('strong', {}, name), h('p', {}, O.stages[level]?.blurb), body);
}

// The office: expansion lives in the hiring tab (no eighth tab).
function officeSection(ctx) {
  const { h, v } = ctx;
  const O = UI_TEXT.office;
  const rent = v.office.rentThisMonth ?? 0;
  const stages = OFFICE_LEVELS.slice(1).map((_, i) => officeStage(ctx, i + 1));
  return h('section', { class: 'office' },
    h('h3', {}, O.title),
    h('p', { class: 'help' }, O.help),
    h('p', {}, fill(O.seatsNow, { seats: v.office.seats }), rent > 0 && ` · ${fill(O.rentTotal, { rent: formatMoney(rent) })}`),
    !v.office.next && h('p', {}, O.allDone),
    h('ul', { class: 'office-list' }, stages));
}

// v1.7: lead hiring, shown above agent hiring while the center needs a lead.
// v1.7 lead / v2.4 QA hiring, shown above agent hiring while the center needs one.
const STAFF_COST = { lead: LEAD_HIRE_COST, qa: QA_HIRE_COST, trainer: TRAINER_HIRE_COST }; // v2.5: trainer
// v2.4: "{name} 씨가 {date}에 합류해요" for a picked hire waiting to join.
function joiningText({ name, day }) {
  const { year, month, date } = dateOf(day);
  return fill(UI_TEXT.hiring.state.picked, { name, date: fill(UI_TEXT.common.shortDate, { year, month, day: date }) });
}

// v2.4: a lead on coaching covers half the QA work while there is no QA (sim/interval.js).
const leadCovers = (v) => v.people.some((p) => p.role === 'lead' && p.task?.kind === 'coaching');

function staffHiring({ h, v, run }, role) {
  const L = UI_TEXT.hiring[role];
  const busy = UI_TEXT.hiring.lead.busy;
  const mine = v.hiring?.role === role;
  let action;
  if (!v.hiring) {
    action = h('button', { type: 'button', 'data-action': `startHiring-${role}`, onclick: () => run({ type: 'startHiring', role }) }, L.start);
  } else if (!mine) action = h('p', { class: 'help' }, busy);
  else if (v.hiring.candidates) action = h('p', {}, UI_TEXT.hiring.state.arrived);
  else action = h('p', {}, fill(L.searching, { n: v.hiring.workdays }));
  const leaving = { lead: v.leadLeaving, qa: v.qaLeaving, trainer: v.trainerLeaving }[role];
  return h('section', { class: `${role}-hiring` },
    h('h3', {}, L.title),
    h('p', { class: 'warn' }, leaving ? L.leaving : role === 'qa' && !leadCovers(v) ? L.missingStopped : L.missing),
    h('p', { class: 'help' }, L.help),
    h('p', {}, fill(L.cost, { cost: formatMoney(STAFF_COST[role]) })),
    action);
}

function hiringPanel(ctx) {
  const { h, v, run } = ctx;
  const H = UI_TEXT.hiring;
  // v2.4: seats of agents on notice count as free (hiring opens at the notice).
  const agents = v.people.filter((p) => p.role === 'agent');
  const leavingAgents = agents.filter((p) => p.onNotice).length;
  const joiners = (v.joining ?? []).filter((j) => j.role === 'agent').length;
  const free = Math.max(0, v.office.seats - agents.length - joiners + leavingAgents);
  const soon = Math.min(free, leavingAgents);
  let state;
  if (!v.hiring) state = free > 0 ? H.state.ready : H.noSeats;
  else if (['lead', 'qa', 'trainer'].includes(v.hiring.role)) state = H.lead.busy;
  else if (v.hiring.candidates) state = H.state.arrived;
  else state = fill(H.state.searching, { n: v.hiring.workdays });
  const joining = (v.joining ?? []).length > 0
    && h('ul', { class: 'joining' }, v.joining.map((j) => h('li', {}, joiningText(j))));
  return [title(h, H.title, H.help),
    joining,
    v.needsLead && staffHiring(ctx, 'lead'),
    v.needsQa && staffHiring(ctx, 'qa'),
    v.needsTrainer && staffHiring(ctx, 'trainer'), // v2.5
    h('p', { class: 'state' }, state),
    h('p', {}, fill(H.cost, { cost: formatMoney(HIRE_COST) })),
    (free > 0 || v.hiring) && h('p', {}, free > 0 ? fill(H.seats, { n: free }) : H.noSeats, soon > 0 && ` · ${fill(H.seatsSoon, { n: soon })}`),
    !v.hiring && free > 0 && h('button', { type: 'button', 'data-action': 'startHiring', onclick: () => run({ type: 'startHiring' }) }, H.start),
    h('p', { class: 'help' }, H.probationNote),
    h('p', { class: 'help' }, H.noRefund),
    officeSection(ctx)];
}

function clientsPanel({ h, v }) {
  const C = UI_TEXT.clients;
  const M = UI_TEXT.metrics;
  const mixed = hasChannels(v);
  const rows = v.clients.map((c) => {
    const def = CLIENTS.find((d) => d.id === c.id);
    const t = c.today;
    // Email has no wait or abandon: its on-time share and backlog stand in.
    const email = c.channel === 'email';
    return h('tr', { 'data-client': c.id, class: c.active ? null : 'ended' },
      h('th', { scope: 'row' }, c.name, mixed && [' ', channelLabel(h, c)],
        h('br'), h('small', {}, fill(C.fee, { cost: def ? formatMoney(def.monthlyFee) : null }))),
      h('td', {}, nationName(def?.nation)),
      h('td', {}, formatTarget(c)),
      h('td', {}, email ? `${M.onTime} ${formatPct(c.onTime ?? null)}` : formatPct(t.serviceLevel)),
      h('td', {}, email ? `${M.backlog} ${fill(M.backlogUnit, { n: Math.round(c.backlog ?? 0) })}` : formatSec(t.asaSec)),
      h('td', {}, !email && t.offered > 0 ? fill(M.abandonedUnit, { n: t.abandoned }) : M.none),
      h('td', {}, formatDecimal(c.satisfaction)),
      h('td', {}, formatDecimal(t.agents)),
      h('td', {}, c.active ? C.active : C.ended,
        c.active && c.churnWorkdaysLeft !== null && c.churnWorkdaysLeft !== undefined
          && h('div', { class: 'warn' }, fill(C.churnWarning, { days: c.churnWorkdaysLeft }))));
  });
  const head = [C.colName, C.colNation, C.colTarget, C.colSL, C.colAsa, C.colAbandoned, C.colSatisfaction, C.colAgents, '']
    .map((x) => h('th', {}, x));
  return [title(h, C.title, `${M.today}`),
    !v.clients.some((c) => c.active) && h('p', { class: 'warn' }, C.empty),
    h('table', { class: 'clients' }, h('thead', {}, h('tr', {}, head)), h('tbody', {}, rows))];
}

function calendarPanel({ h, v }) {
  const K = UI_TEXT.calendar;
  const rest = NATIONS.map((n) => h('p', { class: 'help' },
    fill(K.weeklyRest, { nation: n.name, days: n.weeklyRest.map((d) => PLANET.weekdays[d]).join('·') })));
  const list = v.calendar ?? [];
  const rows = list.map((x) => {
    const def = NATIONS.find((n) => n.id === x.nation)?.holidays.find((d) => d.id === x.id);
    const people = v.people.filter((p) => p.nation === x.nation).map((p) => p.name);
    const notes = [x.startDay <= v.day && K.today,
      def?.callEffect.during < 1 && K.callsDown, def?.callEffect.after > 1 && K.callsUp].filter(Boolean);
    return h('tr', { 'data-holiday': x.id },
      h('td', {}, formatDate(x.date)),
      h('td', {}, nationName(x.nation)),
      h('td', { title: def?.blurb }, x.name, ' ', h('small', {}, fill(K.length, { days: x.length })),
        notes.length > 0 && h('div', { class: 'help' }, notes.join(' · '))),
      h('td', {}, people.length > 0 ? people.join(', ') : K.noPeople));
  });
  return [title(h, K.title, K.help), rest,
    list.length === 0 ? h('p', {}, K.empty)
      : h('table', { class: 'calendar' },
        h('thead', {}, h('tr', {}, [K.colDate, K.colNation, K.colHoliday, K.colPeople].map((c) => h('th', {}, c)))),
        h('tbody', {}, rows))];
}

// v1.9: today's breaks against the forecast; each break moves 15 minutes.
const BREAK_KINDS = ['am', 'lunch', 'pm'];
function breaksPanel({ h, v, run }) {
  const B = UI_TEXT.breaks;
  const board = v.breakBoard;
  if (!board || board.rows.length === 0) return [title(h, B.title, B.help), h('p', {}, B.none)];
  const who = board.by === 'lead' && board.lead ? fill(B.byLead, { name: board.lead }) : B.byAuto;
  const peak = Math.max(1, ...board.slots.map((x) => x.calls));
  const bars = board.slots.map((x) => h('div', {
    class: x.busy ? 'break-slot busy' : 'break-slot',
    title: fill(B.slot, { time: formatTime(x.minute), calls: Math.round(x.calls), n: x.away }),
  },
  h('span', { class: 'bar', style: `height: ${Math.round((x.calls / peak) * 100)}%` }),
  h('small', { class: 'away' }, String(x.away)),
  h('small', { class: 'time' }, x.minute % 60 === 0 ? formatTime(x.minute) : '')));
  const busy = board.slots.filter((x) => x.busy)
    .map((x) => h('li', { class: 'bad' }, `${formatTime(x.minute)} · ${fill(B.busy, { n: x.away })}`));
  const byId = new Map(v.people.map((p) => [p.id, p]));
  const rows = board.rows.map((r) => {
    const p = byId.get(r.personId);
    const cells = BREAK_KINDS.map((kind) => {
      const b = r.breaks[kind];
      const step = (dir) => h('button', {
        type: 'button', 'data-step': dir, 'aria-label': `${p?.name ?? r.personId} ${B[kind]} ${B[dir]}`, title: B[dir],
        disabled: !b[dir],
        onclick: () => run({ type: 'moveBreak', personId: r.personId, kind, start: b.start + (dir === 'later' ? 15 : -15) }),
      }, dir === 'later' ? '▶' : '◀');
      // v2.3: 📌 pins the break to its time every day (aria-pressed), "매일" marks it.
      const who = p?.name ?? r.personId;
      const pin = h('button', {
        type: 'button', 'data-pin': kind, 'aria-pressed': String(b.pinned === true),
        'aria-label': `${who} ${B[kind]} ${b.pinned ? B.unpin : B.pin}`, title: b.pinned ? B.unpin : B.pin,
        onclick: () => run({ type: b.pinned ? 'unpinBreak' : 'pinBreak', personId: r.personId, kind }),
      }, '📌');
      return h('td', { 'data-break': kind, 'data-label': B[kind] }, step('earlier'), ' ', h('span', { class: 'break-time' }, formatTime(b.start)), ' ', step('later'), ' ', pin,
        b.pinned && h('small', { class: 'pinned' }, ' ', B.pinned),
        b.ruleOff !== null && b.ruleOff !== undefined && h('small', { class: 'pin-off' }, fill(B.pinnedOff, { time: formatTime(b.ruleOff) })));
    });
    return h('tr', { 'data-person': r.personId },
      h('th', { scope: 'row' }, p?.name ?? r.personId, r.edited && h('small', { class: 'edited' }, ' ', B.edited)),
      h('td', {}, p ? roleText(p) : ''),
      cells);
  });
  const head = h('thead', {}, h('tr', {}, h('th', {}, UI_TEXT.roster.colName), h('th', {}, UI_TEXT.tasks.colRole), BREAK_KINDS.map((k) => h('th', {}, B[k]))));
  return [title(h, B.title, B.help),
    h('p', { class: 'break-by' }, who),
    h('p', { class: 'help' }, B.pinHelp),
    h('div', { class: 'break-chart' }, bars),
    h('p', { class: 'help' }, B.legend),
    busy.length > 0 && h('ul', { class: 'break-busy' }, busy),
    h('table', { class: 'breaks' }, head, h('tbody', {}, rows))];
}

const BODIES = {
  people: peoplePanel,
  roster: rosterPanel,
  breaks: breaksPanel,
  tasks: tasksPanel,
  research: researchPanel,
  hiring: hiringPanel,
  clients: clientsPanel,
  calendar: calendarPanel,
};
