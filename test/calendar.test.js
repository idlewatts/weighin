/* Walks the real metrics engine across every day of a 7-week challenge by moving
   the start date, and checks the invariants that should hold on each day. */
const path = require('node:path');
const fs = require('node:fs');
const DIR = path.join(__dirname, 'auditdata');

fs.mkdirSync(DIR, { recursive: true });
process.env.WEIGHIN_DATA = DIR;

const D = require('../db.js');
const M = require('../metrics.js');

const DAY = 86400000;
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const todayNum = M.dayNum(M.todayISO());
const TOTAL = 7;

D.setSetting('goal_pct', 5);
D.setSetting('weekly_step_target', 70000);
D.setSetting('group_name', 'Audit');
D.db.prepare('INSERT INTO users(name,color_slot,unit,start_kg,is_admin,created_at) VALUES(?,0,?,?,1,?)')
  .run('A', 'lb', 100, new Date().toISOString());

const fails = [];
const check = (offset, label, ok, detail) => {
  if (!ok) fails.push(`offset ${String(offset).padStart(2)} (${label}): ${detail}`);
};

for (let offset = 0; offset <= TOTAL * 7 + 2; offset++) {
  // start date = today - offset, so "today" sits at that offset in the challenge
  const startDay = todayNum - offset;
  D.setSetting('start_date', iso(startDay));
  D.setSetting('target_date', iso(startDay + TOTAL * 7));
  const c = M.config();

  const isWeighInDay = offset > 0 && offset % 7 === 0;
  const expectedTotalWeeks = TOTAL;

  check(offset, 'totalWeeks', c.totalWeeks === expectedTotalWeeks,
    `got ${c.totalWeeks}, want ${expectedTotalWeeks}`);

  // the final weigh-in day must still be inside the challenge
  check(offset, 'finished', c.finished === (offset > TOTAL * 7),
    `finished=${c.finished} at offset ${offset} (final weigh-in is offset ${TOTAL * 7})`);

  // currentWeek must be a valid index
  check(offset, 'currentWeek range', c.currentWeek >= 0 && c.currentWeek < TOTAL,
    `currentWeek=${c.currentWeek}`);

  // the current week's weigh-in day must not already be in the past
  if (!c.finished) {
    const wi = c.weighInDay(c.currentWeek);
    check(offset, 'weigh-in not stale', wi >= c.today,
      `currentWeek=${c.currentWeek} weigh-in ${wi} is before today ${c.today}`);
  }

  // every weigh-in day must map back to the week it closes
  for (let w = 0; w < TOTAL; w++) {
    const off = M.dayNum(c.weighInDay(w)) - startDay;
    check(offset, 'weighInDay maths', off === (w + 1) * 7,
      `week ${w} weigh-in at offset ${off}, want ${(w + 1) * 7}`);
  }

  // the last weigh-in should land on the target date
  check(offset, 'last weigh-in == target', c.weighInDay(TOTAL - 1) === c.targetDate,
    `${c.weighInDay(TOTAL - 1)} vs target ${c.targetDate}`);
}

/* pace line sanity, independent of dates */
D.setSetting('start_date', iso(todayNum - 14));
D.setSetting('target_date', iso(todayNum - 14 + TOTAL * 7));
const st = M.buildState();
const m = st.members[0];
const gl = m.goalLine;
check('-', 'goalLine length', gl.length === TOTAL, `${gl.length}`);
check('-', 'pace monotonic', gl.every((v, i) => i === 0 || v <= gl[i - 1] + 1e-9), 'not decreasing');
check('-', 'pace ends at target', Math.abs(gl[TOTAL - 1] - m.targetKg) < 1e-9,
  `${gl[TOTAL - 1]} vs ${m.targetKg}`);
check('-', 'first pace step', Math.abs(gl[0] - (m.startKg - (m.startKg - m.targetKg) / TOTAL)) < 1e-9,
  `${gl[0]}`);

console.log(fails.length ? 'FAILURES:\n  ' + fails.slice(0, 25).join('\n  ') : 'all invariants hold');
console.log('\ntotal failures:', fails.length);

