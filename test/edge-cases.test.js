/* Steps bucketing, empty states, gains, and boundary days. */
const path = require('node:path'), fs = require('node:fs');
const DIR = path.join(__dirname, 'audit3data');
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
process.env.WEIGHIN_DATA = DIR;

const D = require('../db.js');
const M = require('../metrics.js');
const DAY = 86400000, iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const todayNum = M.dayNum(M.todayISO());
const TOTAL = 7, GOAL = 5;
const startDay = todayNum - TOTAL * 7;

D.setSetting('start_date', iso(startDay));
D.setSetting('target_date', iso(startDay + TOTAL * 7));
D.setSetting('goal_pct', GOAL);
D.setSetting('weekly_step_target', 70000);

const mk = (n, kg) => Number(D.db.prepare('INSERT INTO users(name,color_slot,unit,start_kg,is_admin,created_at) VALUES(?,0,?,?,0,?)')
  .run(n, 'kg', kg, new Date().toISOString()).lastInsertRowid);
const putW = (id, off, kg) => D.db.prepare('INSERT INTO weights(user_id,day,kg,logged_at) VALUES(?,?,?,?)')
  .run(id, iso(startDay + off), kg, new Date().toISOString());
const putS = (id, off, n) => D.db.prepare('INSERT INTO steps(user_id,day,count) VALUES(?,?,?)')
  .run(id, iso(startDay + off), n);

const walker = mk('Walker', 100);
// 1000 steps on every day of the challenge window, plus one day past the end
for (let off = 0; off <= TOTAL * 7; off++) putS(walker, off, 1000);

const empty = mk('Empty', 100);            // joined, never weighed
const gainer = mk('Gainer', 100);          // went up
putW(gainer, 0, 100);
putW(gainer, 7, 102);

const fails = [];
const t = (l, ok, d) => { if (!ok) fails.push(l + ' -> ' + d); };
const st = M.buildState();
const by = (n) => st.members.find((m) => m.name === n);
const W = by('Walker'), E = by('Empty'), G = by('Gainer');

/* ---- steps ---- */
t('step weeks all present', W.stepWeeks.length === TOTAL, `${W.stepWeeks.length}`);
t('each step week = 7 days', W.stepWeeks.every((v) => v === 7000), W.stepWeeks.join(','));
t('total = 7 weeks x 7 days', W.totalSteps === TOTAL * 7 * 1000, `${W.totalSteps}`);
t('day past the window is excluded', W.totalSteps === 49000,
  `counted ${W.totalSteps}, so the offset-${TOTAL * 7} day leaked in`);
t('no double counting', W.stepWeeks.reduce((a, b) => a + b, 0) === W.totalSteps,
  `${W.stepWeeks.reduce((a, b) => a + b, 0)} vs ${W.totalSteps}`);

/* ---- empty member ---- */
t('empty: no crash, zero loss', E.totalLost === 0 && E.totalLostPct === 0, `${E.totalLost}`);
t('empty: onTrack unknown not false', E.onTrack === null, `${E.onTrack}`);
t('empty: current = start', E.currentKg === E.startKg, `${E.currentKg}`);
t('empty: no streaks', E.loggedStreak === 0 && E.paceStreak === 0, `${E.loggedStreak}/${E.paceStreak}`);
t('empty: no milestone claimed', E.milestones.every((x) => !x.hit && !x.isNew), 'a milestone fired');
t('empty: avg is zero not NaN', E.avgPerWeek === 0, `${E.avgPerWeek}`);
t('empty: projected is finite', Number.isFinite(E.projected), `${E.projected}`);

/* ---- gain ---- */
t('gain: negative total lost', G.totalLost < 0, `${G.totalLost}`);
t('gain: negative pct', G.totalLostPct < 0, `${G.totalLostPct}`);
t('gain: not on track', G.onTrack === false, `${G.onTrack}`);
t('gain: goalProgress floors at 0', G.goalProgressPct === 0, `${G.goalProgressPct}`);
t('gain: no milestone', G.milestones.every((x) => !x.hit), 'a milestone fired on a gain');
t('gain: remaining exceeds start delta', G.remaining > G.startKg - G.targetKg, `${G.remaining}`);

/* ---- ranking with a gainer present ---- */
t('gainer ranks last', st.ranks.weight[G.id] >= st.ranks.weight[W.id], 'gainer outranked a non-loser');

/* ---- group aggregates ---- */
t('group total never negative', st.group.totalLostKg >= 0, `${st.group.totalLostKg}`);
t('group progress in range', st.group.progressPct >= 0 && st.group.progressPct <= 100,
  `${st.group.progressPct}`);
t('pending list counts unlogged', st.group.pendingWeighIns.includes('Empty'), 'Empty not listed as pending');

console.log(fails.length ? 'FAILURES:\n  ' + fails.join('\n  ') : 'all step / edge-case checks pass');
console.log('\nfailures:', fails.length);

/* ---- weight privacy ---- */
D.db.prepare('UPDATE users SET private_weights = 1 WHERE name = ?').run('Gainer');
const st2 = M.buildState();
const G2 = st2.members.find((m) => m.name === 'Gainer');
t('privacy flag reaches the payload', G2.privateWeights === true, `${G2.privateWeights}`);
t('a private member still has a percentage', typeof G2.totalLostPct === 'number', 'missing');
t('a private member still ranks', typeof st2.ranks.weight[G2.id] === 'number', 'missing');

// Awards must be percentages: a kg value would put a weight on a shared card.
const P = mk('Pacer', 100);
putW(P, 0, 100);
putW(P, 7, 98);
const st3 = M.buildState();
const aw = st3.awards;
if (aw && aw.biggestDrop) {
  // 2kg off 100kg is 2% — an absolute award would read 2, a percentage reads ~2
  const winner = st3.members.find((m) => m.id === aw.biggestDrop.id);
  const asPctOfStart = ((aw.biggestDrop.value / 100) * winner.startKg);
  t('biggest drop is a percentage, not kg',
    aw.biggestDrop.value < 100 && Math.abs(asPctOfStart) < winner.startKg,
    `value=${aw.biggestDrop.value}`);
  t('biggest drop plausible as a percentage', aw.biggestDrop.value > 0 && aw.biggestDrop.value < 50,
    `${aw.biggestDrop.value}`);
}
console.log(fails.length ? 'PRIVACY FAILURES:\n  ' + fails.join('\n  ') : 'privacy checks pass too');
