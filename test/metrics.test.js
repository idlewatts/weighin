/* Checks the per-member formulas against data with known answers. */
const path = require('node:path'), fs = require('node:fs');
const DIR = path.join(__dirname, 'audit2data');
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
process.env.WEIGHIN_DATA = DIR;

const D = require('../db.js');
const M = require('../metrics.js');
const DAY = 86400000, iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const todayNum = M.dayNum(M.todayISO());
const TOTAL = 7, GOAL = 5;

// Put "today" one day after the final weigh-in so the whole challenge is logged.
const startDay = todayNum - (TOTAL * 7);
D.setSetting('start_date', iso(startDay));
D.setSetting('target_date', iso(startDay + TOTAL * 7));
D.setSetting('goal_pct', GOAL);
D.setSetting('weekly_step_target', 70000);

const mk = (name, startKg) => Number(D.db
  .prepare('INSERT INTO users(name,color_slot,unit,start_kg,is_admin,created_at) VALUES(?,0,?,?,0,?)')
  .run(name, 'kg', startKg, new Date().toISOString()).lastInsertRowid);
const put = (id, off, kg) => D.db
  .prepare('INSERT INTO weights(user_id,day,kg,logged_at) VALUES(?,?,?,?)')
  .run(id, iso(startDay + off), kg, new Date().toISOString());

// PERFECT: loses exactly the pace amount at every weigh-in
const perfect = mk('Perfect', 100);
const tgt = 100 * (1 - GOAL / 100);
put(perfect, 0, 100);
for (let w = 0; w < TOTAL; w++) put(perfect, (w + 1) * 7, 100 - (100 - tgt) * ((w + 1) / TOTAL));

// HALF: loses half the required amount
const half = mk('Half', 200);
put(half, 0, 200);
for (let w = 0; w < TOTAL; w++) put(half, (w + 1) * 7, 200 - (200 * GOAL / 100) * 0.5 * ((w + 1) / TOTAL));

// SAMEPCT: different body size, identical percentage lost -> must tie with Half
const same = mk('SamePct', 400);
put(same, 0, 400);
for (let w = 0; w < TOTAL; w++) put(same, (w + 1) * 7, 400 - (400 * GOAL / 100) * 0.5 * ((w + 1) / TOTAL));

const st = M.buildState();
const by = (n) => st.members.find((m) => m.name === n);
const P = by('Perfect'), H = by('Half'), S = by('SamePct');
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const fails = [];
const t = (label, ok, detail) => { if (!ok) fails.push(label + ' -> ' + detail); };

t('perfect hits target exactly', near(P.currentKg, P.targetKg), `${P.currentKg} vs ${P.targetKg}`);
t('perfect lost exactly goal%', near(P.totalLostPct, GOAL), `${P.totalLostPct}`);
t('perfect on track', P.onTrack === true, `${P.onTrack}`);
t('perfect pace delta ~0', near(P.paceDelta, 0, 1e-9), `${P.paceDelta}`);
t('perfect goalProgress 100', near(P.goalProgressPct, 100), `${P.goalProgressPct}`);
t('perfect remaining ~0', near(P.remaining, 0, 1e-9), `${P.remaining}`);
t('perfect pace streak = all weeks', P.paceStreak === TOTAL, `${P.paceStreak}`);
t('perfect logged streak = all weeks', P.loggedStreak === TOTAL, `${P.loggedStreak}`);
t('perfect target milestone hit', P.milestones.at(-1).hit === true, 'not hit');

t('half is behind', H.onTrack === false, `${H.onTrack}`);
t('half lost 2.5%', near(H.totalLostPct, GOAL / 2), `${H.totalLostPct}`);
t('half goalProgress 50', near(H.goalProgressPct, 50), `${H.goalProgressPct}`);

t('equal % ties on the board', near(H.totalLostPct, S.totalLostPct),
  `${H.totalLostPct} vs ${S.totalLostPct}`);
t('equal % share a rank', st.ranks.weight[H.id] === st.ranks.weight[S.id],
  `${st.ranks.weight[H.id]} vs ${st.ranks.weight[S.id]}`);
t('bigger person did not win on absolute', S.totalLost > H.totalLost && st.ranks.weight[S.id] === st.ranks.weight[H.id],
  'absolute loss leaked into ranking');

// internal consistency
for (const m of [P, H, S]) {
  const elapsed = m.latestWeek + 1;
  t(`${m.name}: avgPerWeek x elapsed = totalLost`, near(m.avgPerWeek * elapsed, m.totalLost, 1e-9),
    `${m.avgPerWeek * elapsed} vs ${m.totalLost}`);
  t(`${m.name}: weeksLeft is 0 at the end`, m.weeksLeft === 0, `${m.weeksLeft}`);
  t(`${m.name}: onTrack agrees with paceDelta`, m.onTrack === (m.paceDelta >= -0.02),
    `onTrack=${m.onTrack} paceDelta=${m.paceDelta}`);
  t(`${m.name}: goalLine ends at target`, near(m.goalLine.at(-1), m.targetKg), `${m.goalLine.at(-1)}`);
  t(`${m.name}: series has every week`, m.series.length === TOTAL, `${m.series.length}`);
  t(`${m.name}: start row is not a weigh-in`, m.daily.filter((d) => d.isStart).length === 1
    && !m.daily.find((d) => d.isStart).isWeighIn, 'start row mis-flagged');
  t(`${m.name}: weigh-in count`, m.daily.filter((d) => d.isWeighIn).length === TOTAL,
    `${m.daily.filter((d) => d.isWeighIn).length}`);
}

console.log(fails.length ? 'FAILURES:\n  ' + fails.join('\n  ') : 'all member-metric checks pass');
console.log('\nfailures:', fails.length);
