import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runPolicy, wornDown, idleYearVerdict, idleCashVerdict, fullFeeShare, expansionVerdict, channelsVerdict, emailLost, emailStruggles, emailKept,
  leadSkillVerdict, leadHireVerdict, qaHireVerdict, QA_COMPARE_FROM, CASH_EXTRA_SEEDS, trainerHireVerdict,
} from '../tools/autoplay.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const SL_TARGET = 0.8; // both starting clients aim for 80%

// A whole year of each policy, played once and shared by the tests below.
// The idle game takes no decisions, so its first 180 days are the same as a
// 180-day game: the 180-day checks read them with wornDown(r, 180).
let played;
function year() {
  played ??= {
    idle: SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'idle' })),
    sensible: SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible' })),
  };
  return played;
}

// "Worn down" (tools/autoplay.js wornDown): a game over, or two or more
// burnouts. The same rule is applied to sensible play below, which must
// mostly stay clear of it, so this test cannot pass for any policy.
test('doing nothing wears people down within a few months', () => {
  const runs = year().idle;
  const worn = runs.filter((r) => wornDown(r, 180));
  assert.ok(worn.length >= 8, `worn down on ${worn.length}/10 seeds`);
  // Not a collapse: every idle game reaches its first month end.
  for (const r of runs) assert.ok(r.survivedDays >= 30, `idle game over on day ${r.survivedDays}`);
});

test('sensible play survives a year', () => {
  const runs = year().sensible;
  const ok = runs.filter((r) => !r.gameOver && r.avgSL >= 0.9 * SL_TARGET);
  assert.ok(ok.length >= 8, `survived on ${ok.length}/10 seeds: ${runs.map((r) => r.avgSL.toFixed(2)).join(' ')}`);
  // Taking care works: by the same rule as the idle test, at most 2 seeds
  // are worn down in the first 180 days.
  const worn = runs.filter((r) => wornDown(r, 180));
  assert.ok(worn.length <= 2, `sensible play worn down on ${worn.length}/10 seeds`);
  // The fee cut is a penalty, not the normal state. Re-based in v1.6 (real
  // breaks): 70% -> 65%, as the autoplay check; breaks in the hours one shift
  // covers alone cost some met days (69.2% measured). Idle stays far lower
  // (tools/autoplay.js checks the 15-point gap).
  const full = runs.reduce((s, r) => s + r.feeMonths.full, 0);
  const total = runs.reduce((s, r) => s + r.feeMonths.total, 0);
  assert.ok(full / total >= 0.65, `full fee in ${full}/${total} client-months`);
  // Money: still positive after twelve month ends, and grown on average.
  const cash = runs.map((r) => r.monthCash[11]);
  assert.ok(cash.every((c) => c > 0), `cash after 12 months: ${cash.join(' ')}`);
  assert.ok(cash.reduce((s, c) => s + c, 0) / cash.length > 20000, `cash after 12 months: ${cash.join(' ')}`);
  // The core moment: a finished research helps someone who is worn or ill.
  const helped = runs.reduce((s, r) => s + r.helped, 0) / runs.length;
  assert.ok(helped >= 1, `research helped ${helped} times per seed`);
});

test('hands-off play does not win a year', () => {
  const { idle, sensible } = year();
  const v = idleYearVerdict(idle, sensible);
  const cash = (runs) => runs.map((r) => Math.round(r.cash)).join(' ');
  assert.equal(v.poorer, SEEDS.length, `idle cash ${cash(idle)} vs sensible ${cash(sensible)}`);
  assert.ok(v.rankS <= 2, `idle reached the S milestone on ${v.rankS}/10 seeds`);
  assert.ok(v.lost >= 7, `idle lost someone or the game on ${v.lost}/10 seeds`);
});

// v1.8: hands-off play keeps at most half of sensible play's cash after a year
// (deeper fee cut below 40% met days; about 38% measured, 64% before).
test('hands-off play ends the year with at most half of sensible play\'s cash (v1.8)', () => {
  const { idle, sensible } = year();
  const v = idleCashVerdict(idle, sensible);
  assert.ok(v.idleMean <= v.sensibleMean / 2, `idle mean ${Math.round(v.idleMean)} vs sensible ${Math.round(v.sensibleMean)}`);
});

// Added in v1.6 (real breaks): the idle guard above looks at one year, but
// idle play can reach S in year 2 (4/10 seeds within 720 days measured; most
// of the other idle games end first). Bar: at most 4/10, so S stays rare for
// hands-off play; sensible play reaches it on 10/10. No margin over the
// measurement (v1.5: 5/10): a change that lets idle reach S on a fifth seed
// should be looked at, not waved through.
test('hands-off play rarely reaches S even in two years', () => {
  const runs = SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'idle' }));
  const n = runs.filter((r) => r.rankS).length;
  assert.ok(n <= 4, `idle reached the S milestone within 720 days on ${n}/10 seeds`);
});

// v1.6 (design: a lead who schedules breaks badly costs SLA and dropped calls):
// the same seeds of sensible play for a year with the lead's 스케줄링 (planning)
// set to 8 and to 1. The skilled lead has fewer abandoned calls and an equal or
// higher service level on at least 8 of 10 seeds (10/10 measured).
test('a skilled lead loses fewer calls than an unskilled one on the same seeds', () => {
  const high = SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible', leadPlanning: 8 }));
  const low = SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible', leadPlanning: 1 }));
  const v = leadSkillVerdict(high, low);
  const show = (k) => v.seeds.map((s) => `${k === 'sl' ? (s.high.sl * 100).toFixed(2) : s.high[k]}/${k === 'sl' ? (s.low.sl * 100).toFixed(2) : s.low[k]}`).join(' ');
  assert.ok(v.better >= 8, `better on ${v.better}/10: abandoned ${show('abandoned')}, SL ${show('sl')}`);
});

// The brief's offers-S guard for v1.2 ("제안 수락 sensible의 S 이정표가 v1.1(3/10)보다
// 나빠지지 않는다"): the same check as v1.1, the 13th line of the autoplay checks.
// Re-based in v1.6 (real breaks): within two years on >= 8/10 seeds (was within
// a year on >= 3/10). With real breaks the three-client year holds 73-87 at best,
// so S comes in year 2 (10/10 measured). The S threshold stays 90: idle holds
// 89.1 for 30 workdays in year 1 on seed 1, so a lower one lets idle reach S.
test('sensible play that takes client offers can still reach S within two years (offers-S guard, re-based v1.6)', () => {
  // Eight seats for three clients: every seed loses a client, which keeps 15
  // off the reputation for 180 days; S comes back after that.
  const runs = SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', acceptOffers: true }));
  const s = runs.filter((r) => r.rankS).length;
  assert.ok(s >= 8, `S milestone on ${s}/10 seeds`);
});

// Two years of sensible play: without expansion, expanding greedily (every
// offer the office can staff) and expanding while keeping service (v1.2),
// played once and shared by the tests below.
let twoYears;
function twoYear() {
  twoYears ??= {
    plain: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible' })),
    greedy: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'greedy' })),
    keep: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep' })),
  };
  return twoYears;
}

test('sensible play keeps its fees over two years (calls stop growing after two quarters)', () => {
  const runs = twoYear().plain;
  assert.equal(runs.filter((r) => r.gameOver).length, 0);
  for (const [from, to] of [[0, 360], [360, 720]]) {
    const share = fullFeeShare(runs, from, to);
    assert.ok(share >= 0.65, `full fee in ${(share * 100).toFixed(1)}% of client-months, days ${from}-${to}`);
  }
});

// v1.2: a player who keeps service (at most three weekday clients plus the
// weekend client) can expand and come out ahead: expansion 1 finishes within
// two years, fees stay paid in full, and the cash at day 720 is not below
// sensible play without expansion on most seeds. Re-based in v1.6 (real
// breaks): not poorer on >= 6/10 (was >= 8); three weekday clients on 8 seats
// are squeezed hardest by real breaks (6/10 measured, two seeds near a tie).
test('sensible play that keeps service finishes expansion 1 and is not poorer for it', () => {
  const { plain, keep } = twoYear();
  const v = expansionVerdict(keep, plain);
  const days = keep.map((r) => r.level1Day ?? '-').join(' ');
  const cash = (runs) => runs.map((r) => Math.round(r.cash)).join(' ');
  assert.ok(v.built >= 8, `expansion 1 finished on ${v.built}/10 seeds (days ${days})`);
  assert.ok(v.fees.every((f) => f >= 0.65), `fees in full ${v.fees.map((f) => (f * 100).toFixed(1)).join('% / ')}%`);
  // v1.8: back to >= 8 (level 1 rent 3000 -> 2000; 9/10 measured).
  assert.ok(v.notPoorer >= 8, `not poorer on ${v.notPoorer}/10: expanded ${cash(keep)} vs not ${cash(plain)}`);
  for (const r of keep) assert.equal(r.gameOver, null, `game over on day ${r.survivedDays}`);
});

// Expansion is not easy money: taking every offer the office can staff earns
// more than keeping service, and pays for it in service.
test('greedy expansion trades service for cash', () => {
  const { keep, greedy } = twoYear();
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const fee = (runs) => fullFeeShare(runs, 0, 720);
  assert.ok(mean(greedy.map((r) => r.cash)) > mean(keep.map((r) => r.cash)), 'greedy is not richer');
  assert.ok(fee(greedy) < fee(keep) - 0.1, `fees in full: greedy ${fee(greedy)} vs keep ${fee(keep)}`);
});

// The weekend crew keeps a five-day week: nobody is rostered six days (x1.5 fatigue).
test('the weekend crew keeps a five-day week', () => {
  const { keep, greedy } = twoYear();
  const runs = [...keep, ...greedy];
  assert.ok(runs.some((r) => r.weekendDays > 0), 'no seed opened on a weekend');
  for (const r of runs) assert.equal(r.sixDay, 0, `person-days rostered six days or more: ${r.sixDay}`);
});

// v1.3: the keep-service game that also researches the chat and mail desks and
// takes both channel clients (staffing the mail), and the same game leaving
// the mail unstaffed, over 720 days. Compared with keep-service (above).
let channelGames;
function channelRuns() {
  channelGames ??= {
    staff: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep', channels: 'staff' })),
    nostaff: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep', channels: 'nostaff' })),
    single: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep', channels: 'single' })),
    pair: SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep', channels: 'pair' })),
  };
  return channelGames;
}

test('chat and email clients can be run well and are not a loss', () => {
  const { staff } = channelRuns();
  const { keep } = twoYear();
  const extra = {
    runs: CASH_EXTRA_SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep', channels: 'staff' })),
    keep: CASH_EXTRA_SEEDS.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep' })),
  };
  const v = channelsVerdict(staff, keep, extra); // v2.4: mean cash over seeds 1-20
  const cash = (runs) => runs.map((r) => Math.round(r.cash)).join(' ');
  assert.ok(v.active >= 8, `both channel clients active at day 720 on ${v.active}/10: ${staff.map((r) => r.clients.join('+')).join(' ')}`);
  assert.equal(v.backlogOk, SEEDS.length,
    `email backlog within two days of mail: ${staff.map((r) => `${Math.round(r.email.maxBacklog)}/${Math.round(r.email.perDay)}`).join(' ')}`);
  assert.ok(v.fees.every((f) => f >= 0.65), `fees in full ${v.fees.map((f) => (f * 100).toFixed(1)).join('% / ')}%`);
  // Money (user decision 2026-11-25): the mean, not seed by seed (near-ties go either way).
  assert.ok(v.meanCash >= v.keepMeanCash,
    `mean cash (seeds 1-20) ${Math.round(v.meanCash)} vs keep-service ${Math.round(v.keepMeanCash)} (not poorer on ${v.notPoorer}/10): ${cash(staff)} vs ${cash(keep)}`);
  for (const r of staff) assert.equal(r.gameOver, null, `game over on day ${r.survivedDays}`);
});

// Failure condition of the design: email is not free money. Nobody on the mail, the client leaves.
test('an email client nobody answers is lost', () => {
  const { nostaff } = channelRuns();
  const lost = emailLost(nostaff);
  assert.ok(lost >= 8, `email client lost on ${lost}/10: ${nostaff.map((r) => `${r.email.days}d lost ${r.email.lost}`).join(' ')}`);
});

// The design's lesson: one email agent with nobody covering their days off is not enough.
test('one email agent with no cover struggles', () => {
  const { single } = channelRuns();
  const n = emailStruggles(single);
  const met = single.map((r) => (r.email.met === null ? '-' : r.email.met.toFixed(2)));
  assert.ok(n >= 8, `struggled on ${n}/10: met ${met.join(' ')}, lost ${single.map((r) => r.email.lost).join(' ')}`);
});

// Final review I5: two email agents, assigned once with no daily stand-in (what
// the offer text suggests), keep the client: one absent day must not start a
// backlog the pair can never drain.
test('two email agents assigned once keep the email client', () => {
  const { pair } = channelRuns();
  const n = emailKept(pair);
  const met = pair.map((r) => (r.email.met === null ? '-' : r.email.met.toFixed(2)));
  assert.ok(n >= 8, `never lost on ${n}/10: lost ${pair.map((r) => r.email.lost).join(' ')}, met ${met.join(' ')}`);
});

// v1.7: the lead leaves on day 30. Sensible play that hires a new lead (the
// candidate with the higher planning) drops fewer calls over the year than the
// same play without one, on the same seeds.
test('rehiring a lead after the lead leaves drops fewer calls than going without (v1.7)', () => {
  const rehired = SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible', leadLeavesDay: 30 }));
  const without = SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible', leadLeavesDay: 30, hireLead: false }));
  const v = leadHireVerdict(rehired, without);
  assert.ok(v.better >= 8, `better on ${v.better}/10: abandoned ${v.seeds.map((x) => `${x.rehired}/${x.without}`).join(' ')}`);
});

// v2.4: the QA leaves on day 30. Sensible play that hires a new QA (a 꼼꼼함
// candidate first) keeps clients happier over the year than without one.
test('rehiring a QA after the QA leaves keeps clients happier than going without (v2.4)', () => {
  const rehired = SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible', qaLeavesDay: 30 }));
  const without = SEEDS.map((seed) => runPolicy({ seed, days: 360, policy: 'sensible', qaLeavesDay: 30, hireQa: false }));
  const v = qaHireVerdict(rehired, without);
  assert.ok(v.better >= 8, `happier on ${v.better}/10: mean satisfaction ${v.seeds.map((x) => `${x.rehired.toFixed(1)}/${x.without.toFixed(1)}`).join(' ')}`);
});

// v2.4 (11-28): a rehired QA joins 42-70 days after the search starts, so the
// comparison starts at QA_COMPARE_FROM (day 30 + 70 + 20), once the QA is in.
test('qaHireVerdict compares satisfaction from QA_COMPARE_FROM on', () => {
  const run = (early, late) => ({ days: Array.from({ length: 200 }, (_, d) => ({ day: d, clients: { a: { satisfaction: d < QA_COMPARE_FROM ? early : late } } })) });
  assert.equal(QA_COMPARE_FROM, 120);
  const v = qaHireVerdict([run(10, 99)], [run(90, 98)]);
  assert.equal(v.better, 1, 'the days before the QA joins do not count');
  assert.equal(v.seeds[0].rehired, 99);
});

// v2.4 (user decision 11-28): the mean-cash bar of the channels check reads
// seeds 1-20 (CASH_EXTRA_SEEDS adds 11-20); the other bars stay on 1-10.
test('channelsVerdict: mean cash over the extra seeds too', () => {
  assert.deepEqual(CASH_EXTRA_SEEDS, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  const r = (cash) => ({ cash, clients: [], email: { maxBacklog: 0, perDay: 1 }, feeMonths: [], days: [] });
  const v = channelsVerdict([r(90)], [r(100)], { runs: [r(130)], keep: [r(100)] });
  assert.equal(v.meanCash, 110);
  assert.equal(v.keepMeanCash, 100);
  assert.equal(v.notPoorer, 0, 'seed by seed: the first ten only');
});

// v2.5: hiring a trainer keeps the lead coaching (no classroom cover) and new
// hires start nesting at least as skilled.
test('trainerHireVerdict counts seeds with more lead coaching; hireSkill is the mean handling at nesting start', () => {
  const run = (coachingSum, skills) => ({ coachingSum, hireSkill: skills });
  const v = trainerHireVerdict([run(10, [5, 7]), run(4, [6])], [run(8, [4]), run(6, [5, 5])]);
  assert.equal(v.better, 1);
  assert.deepEqual(v.seeds, [{ withTrainer: 10, without: 8 }, { withTrainer: 4, without: 6 }]);
  assert.equal(v.hireSkill.withTrainer, 6);
  assert.equal(v.hireSkill.without, 14 / 3);
});

test('v2.5 with a trainer the lead coaches more over two years of expansion', { timeout: 900000 }, () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const withT = twoYear().keep; // sensible play hires a trainer by default
  const without = seeds.map((seed) => runPolicy({ seed, days: 720, policy: 'sensible', expand: 'keep', hireTrainer: false }));
  const v = trainerHireVerdict(withT, without);
  assert.ok(v.better >= 8, `better on ${v.better}/10`);
});
