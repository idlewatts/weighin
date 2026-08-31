'use strict';
const { db, getSetting } = require('./db');

const DAY_MS = 86400000;
const KG_PER_LB = 0.45359237;

/* ---------- date helpers (UTC day arithmetic, timezone-proof) ---------- */

const dayNum = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
};
const isoOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const todayISO = () => {
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/* ---------- unit helpers ---------- */

const toKg = (v, unit) => (unit === 'kg' ? Number(v) : Number(v) * KG_PER_LB);
const fromKg = (kg, unit) => (unit === 'kg' ? kg : kg / KG_PER_LB);

/* ---------- group configuration ---------- */

function config() {
  const start = getSetting('start_date') || todayISO();
  const target = getSetting('target_date') || isoOf(dayNum(start) + 84);
  const startDay = dayNum(start);
  const targetDay = dayNum(target);

  const totalDays = Math.max(1, targetDay - startDay);

  /* The weigh-in schedule, as day-offsets from the start: every seven days, plus
     the target date itself if it does not already fall on one. So a challenge
     that ends mid-week gets a short final stretch rather than a phantom weigh-in
     after it is over, or three unmeasured days before it. */
  const offsets = [];
  for (let o = 7; o <= totalDays; o += 7) offsets.push(o);
  if (!offsets.length || offsets[offsets.length - 1] !== totalDays) offsets.push(totalDays);

  const totalWeeks = offsets.length;
  const today = todayISO();
  const todayOffset = dayNum(today) - startDay;

  // Which weigh-in are we working toward? The first one that has not passed.
  let rawWeek = offsets.findIndex((o) => o >= todayOffset);
  if (rawWeek === -1) rawWeek = totalWeeks;             // every weigh-in is behind us
  if (todayOffset < 0) rawWeek = -1;                    // challenge has not begun

  return {
    groupName: getSetting('group_name') || 'Weigh-In',
    startDate: start,
    targetDate: target,
    goalPct: Number(getSetting('goal_pct') || 3),
    weeklyStepTarget: Number(getSetting('weekly_step_target') || 70000),
    totalWeeks,
    today,
    rawWeek,                                        // negative before the start date
    currentWeek: clamp(rawWeek, 0, totalWeeks - 1),
    started: rawWeek >= 0,
    // Live until the final weigh-in day has passed — that day is when the last
    // measurement is taken, so the challenge is still running on it.
    finished: todayOffset > totalDays,
    totalDays,
    weighInOffsets: offsets,

    // Period w is the stretch ending at weigh-in w: [prev offset, this offset).
    periodStartOffset: (w) => (w === 0 ? 0 : offsets[w - 1]),
    periodDays: (w) => offsets[w] - (w === 0 ? 0 : offsets[w - 1]),
    weekStart: (w) => isoOf(startDay + (w === 0 ? 0 : offsets[w - 1])),
    weekEnd: (w) => isoOf(startDay + offsets[w] - 1),
    weighInDay: (w) => isoOf(startDay + offsets[w]),

    // Which period does a day fall in? The weigh-in morning itself belongs to the
    // period it closes for weight, but not for steps — you have stopped walking it.
    weekOfDay: (iso) => {
      const d = dayNum(iso) - startDay;
      if (d < 0) return -1;
      const i = offsets.findIndex((o) => o > d);
      return i === -1 ? totalWeeks : i;
    },
    offsetOf: (iso) => dayNum(iso) - startDay,
    lastDay: isoOf(startDay + totalDays),

    // The pace line is linear in DAYS, so a short final stretch only ever asks
    // for its own share of the goal.
    paceFraction: (offset) => clamp(offset / totalDays, 0, 1),
  };
}

/* ---------- per-member metrics ---------- */

function memberMetrics(u, weighIns, stepRows, cfg, daily = []) {
  const start = u.start_kg;
  const { totalWeeks, currentWeek, goalPct } = cfg;

  const groupTarget = start * (1 - goalPct / 100);
  // The pace line runs in days, not in weigh-ins, so each weigh-in is judged
  // against however much time has actually elapsed by then.
  const goalFor = (w) => start - (start - groupTarget) * cfg.paceFraction(cfg.weighInOffsets[w]);

  const series = weighIns.slice().sort((a, b) => a.week - b.week);
  const latest = series.length ? series[series.length - 1] : null;
  const prior = series.length > 1 ? series[series.length - 2] : null;

  const current = latest ? latest.kg : start;
  const prevKg = prior ? prior.kg : start;

  const loggedThisWeek = !!latest && latest.week === currentWeek;
  const totalLost = start - current;
  const totalLostPct = start > 0 ? (totalLost / start) * 100 : 0;
  const lastWeekLost = prevKg - current;

  const remaining = current - groupTarget;             // > 0 means still to lose
  const weeksLeft = Math.max(0, totalWeeks - currentWeek - (loggedThisWeek ? 1 : 0));
  const requiredPerWeek = weeksLeft > 0 ? remaining / weeksLeft : remaining;

  const thisWeekTarget = goalFor(currentWeek);
  const nextWeekTarget = goalFor(Math.min(currentWeek + 1, totalWeeks - 1));
  // The actionable number: if this week is already logged, aim at next week.
  const focusWeek = loggedThisWeek ? Math.min(currentWeek + 1, totalWeeks - 1) : currentWeek;
  const focusTarget = loggedThisWeek ? nextWeekTarget : thisWeekTarget;
  const needForFocus = current - focusTarget;

  const paceWeight = goalFor(latest ? latest.week : 0);
  const paceDelta = latest ? paceWeight - current : 0;   // > 0 means ahead of pace
  const onTrack = latest ? current <= paceWeight + 0.02 : null;

  // Measured in days and expressed per week, so a short final stretch does not
  // distort the average.
  const daysElapsed = latest ? cfg.weighInOffsets[latest.week] : 0;
  const avgPerWeek = daysElapsed > 0 ? (totalLost / daysElapsed) * 7 : 0;
  const projected = current - (avgPerWeek / 7) * Math.max(0, cfg.totalDays - daysElapsed);
  const goalProgressPct =
    start > groupTarget ? clamp((totalLost / (start - groupTarget)) * 100, 0, 100) : 100;

  /* ----- streaks: quiet, but they are what gets people on the scale ----- */
  const logged = new Set(series.map((p) => p.week));
  let loggedStreak = 0;
  if (latest) {
    for (let w = latest.week; w >= 0 && logged.has(w); w--) loggedStreak++;
  }
  let paceStreak = 0;
  if (latest) {
    for (let w = latest.week; w >= 0; w--) {
      const p = series.find((s) => s.week === w);
      if (!p || p.kg > goalFor(w) + 0.02) break;
      paceStreak++;
    }
  }

  /* ----- milestones: a ladder of whole percents, then the target ----- */
  const pctOf = (kg) => (start > 0 ? ((start - kg) / start) * 100 : 0);
  const prevPct = prior ? pctOf(prior.kg) : 0;
  const defs = [];
  for (let p = 1; p < goalPct; p++) {
    defs.push({ at: p, label: p === 1 ? 'First 1% down' : `${p}% of body weight down` });
  }
  defs.push({ at: goalPct, label: 'Target reached' });
  const milestones = defs.map((d) => ({
    at: d.at,
    label: d.label,
    hit: totalLostPct >= d.at - 0.001,
    // "new" means this weigh-in is the one that crossed it, so it can be celebrated once
    isNew: !!latest && prevPct < d.at - 0.001 && totalLostPct >= d.at - 0.001,
  }));

  /* ----- steps ----- */
  const byWeek = new Map();
  let totalSteps = 0;
  for (const r of stepRows) {
    const w = cfg.weekOfDay(r.day);
    if (w < 0 || w >= totalWeeks) continue;
    byWeek.set(w, (byWeek.get(w) || 0) + r.count);
    totalSteps += r.count;
  }
  const thisWeekSteps = byWeek.get(currentWeek) || 0;
  const lastWeekSteps = byWeek.get(currentWeek - 1) || 0;
  const stepWeeks = Array.from({ length: totalWeeks }, (_, w) => byWeek.get(w) || 0);
  // A short final stretch gets a proportionally smaller target, so nobody is set
  // an impossible week.
  const periodDays = cfg.periodDays(currentWeek);
  const stepTarget = Math.round(cfg.weeklyStepTarget * (periodDays / 7));

  return {
    id: u.id,
    name: u.name,
    colorSlot: u.color_slot,
    isAdmin: !!u.is_admin,
    joinedAt: u.created_at,
    // The photo itself is fetched from /api/avatar/:id; avatarAt is the cache key.
    hasAvatar: !!u.has_avatar,
    // When set, the UI keeps this member's absolute weights off shared views.
    privateWeights: !!u.private_weights,
    avatarAt: u.avatar_at || null,

    startKg: start,
    currentKg: current,
    targetKg: groupTarget,
    series: series.map((s) => ({ week: s.week, kg: s.kg, day: s.day })),
    // Every reading, weigh-in day or not. The chart draws the official ones
    // boldly and these as faint context.
    daily: daily.map((d) => ({ day: d.day, kg: d.kg, offset: d.offset, isWeighIn: d.isWeighIn, isStart: d.isStart })),
    goalLine: Array.from({ length: totalWeeks }, (_, w) => goalFor(w)),

    totalLost,
    totalLostPct,
    lastWeekLost,
    lastWeekLostFromWeek: prior ? prior.week : null,
    latestWeek: latest ? latest.week : null,
    loggedThisWeek,
    remaining,
    requiredPerWeek,
    weeksLeft,
    thisWeekTarget,
    nextWeekTarget,
    focusWeek,
    focusTarget,
    needForFocus,
    paceWeight,
    paceDelta,
    onTrack,
    avgPerWeek,
    projected,
    projectedHitsTarget: projected <= groupTarget + 0.02,
    goalProgressPct,

    loggedStreak,
    paceStreak,
    milestones,

    thisWeekSteps,
    lastWeekSteps,
    totalSteps,
    stepWeeks,
    stepTarget,
    periodDays,
    stepTargetPct: stepTarget > 0 ? (thisWeekSteps / stepTarget) * 100 : 0,
    hitStepTarget: thisWeekSteps >= stepTarget,
  };
}

/* ---------- whole-group state ---------- */

function buildState() {
  const cfg = config();
  const users = db.prepare('SELECT id, name, color_slot, unit, start_kg, is_admin, goal_kg, step_goal, avatar_at, created_at, private_weights, (avatar IS NOT NULL) AS has_avatar FROM users ORDER BY id').all();
  const allWeights = db.prepare('SELECT user_id, day, kg, logged_at FROM weights').all();
  const allSteps = db.prepare('SELECT user_id, day, count FROM steps').all();

  // Every reading inside the challenge window, for the chart.
  const dailyByUser = new Map();
  // Only the readings that land on a weigh-in day, which is what the leaderboard,
  // the pace line and every metric are computed from.
  const officialByUser = new Map();

  const lastOffset = cfg.totalWeeks * 7;
  for (const w of allWeights) {
    const offset = cfg.offsetOf(w.day);
    if (offset < 0 || offset > lastOffset) continue;

    // Offset 0 is the starting weight. Offsets 7, 14, 21… are weigh-ins 1, 2, 3…
    const isStart = offset === 0;
    const isWeighIn = offset > 0 && offset % 7 === 0;
    const week = isWeighIn ? offset / 7 - 1 : Math.max(0, Math.ceil(offset / 7) - 1);

    if (!dailyByUser.has(w.user_id)) dailyByUser.set(w.user_id, []);
    dailyByUser.get(w.user_id).push({ day: w.day, kg: w.kg, offset, week, isWeighIn, isStart });

    if (isWeighIn) {
      if (!officialByUser.has(w.user_id)) officialByUser.set(w.user_id, new Map());
      officialByUser.get(w.user_id).set(week, { week, kg: w.kg, day: w.day });
    }
  }

  const wByUser = new Map();
  for (const [userId, m] of officialByUser) wByUser.set(userId, Array.from(m.values()));
  for (const list of dailyByUser.values()) list.sort((a, b) => a.offset - b.offset);
  const sByUser = new Map();
  for (const s of allSteps) {
    if (!sByUser.has(s.user_id)) sByUser.set(s.user_id, []);
    sByUser.get(s.user_id).push(s);
  }

  const members = users.map((u) =>
    memberMetrics(u, wByUser.get(u.id) || [], sByUser.get(u.id) || [], cfg, dailyByUser.get(u.id) || [])
  );

  const totalLostKg = members.reduce((a, m) => a + Math.max(0, m.totalLost), 0);
  const totalNeededKg = members.reduce((a, m) => a + (m.startKg - m.targetKg), 0);

  const group = {
    memberCount: members.length,
    totalLostKg,
    totalNeededKg,
    progressPct: totalNeededKg > 0 ? clamp((totalLostKg / totalNeededKg) * 100, 0, 100) : 0,
    // Unclamped, so a group that blows past its goal can see it.
    progressPctRaw: totalNeededKg > 0 ? (totalLostKg / totalNeededKg) * 100 : 0,
    onTrackCount: members.filter((m) => m.onTrack === true).length,
    pendingWeighIns: members.filter((m) => !m.loggedThisWeek).map((m) => m.name),
    totalStepsThisWeek: members.reduce((a, m) => a + m.thisWeekSteps, 0),
    totalStepsAll: members.reduce((a, m) => a + m.totalSteps, 0),
  };

  /* Where everyone stood at the end of week w, so movement can be shown. Uses each
     person's most recent weigh-in at or before that week. */
  const rankAtWeek = (w) => {
    const rows = members.map((m) => {
      const upto = m.series.filter((p) => p.week <= w);
      const kg = upto.length ? upto[upto.length - 1].kg : m.startKg;
      return { id: m.id, pct: m.startKg > 0 ? ((m.startKg - kg) / m.startKg) * 100 : 0 };
    }).sort((a, b) => b.pct - a.pct);
    const out = {};
    let lastVal = null, lastRank = 0;
    rows.forEach((r, i) => {
      const rank = r.pct === lastVal ? lastRank : i + 1;
      out[r.id] = rank;
      lastVal = r.pct;
      lastRank = rank;
    });
    return out;
  };

  // The latest week anyone has actually weighed in for. Movement is measured
  // against that, not against the calendar — mid-week nobody has logged yet, and
  // comparing the current week to the one before would show no movement at all.
  let recapWeek = -1;
  for (const m of members) for (const p of m.series) if (p.week > recapWeek) recapWeek = p.week;

  const nowRanks = rankAtWeek(recapWeek);
  const thenRanks = rankAtWeek(recapWeek - 1);
  for (const m of members) {
    // Positive means climbed. Nothing to compare against in the first week.
    m.rankMove = recapWeek > 0 ? (thenRanks[m.id] || 0) - (nowRanks[m.id] || 0) : 0;
  }

  /* A handful of titles for the most recent week anyone weighed in. Deliberately
     varied — if "biggest drop" were the only award the same person would win every
     week, everyone else would stop caring, and it would quietly reward crash-dieting
     the night before the scale. */
  // How much someone dropped in week `week` — measured against their previous
  // weigh-in, or their starting weight if this is their first.
  const dropAt = (m, week) => {
    const now = m.series.find((p) => p.week === week);
    if (!now) return null;
    const before = m.series.filter((p) => p.week < week);
    const prevKg = before.length ? before[before.length - 1].kg : m.startKg;
    return prevKg - now.kg;
  };

  const awardsFor = (w) => {
    if (w < 0) return null;
    const best = (fn) => {
      let top = null;
      for (const m of members) {
        const v = fn(m);
        if (v === null || v === undefined || !(v > 0)) continue;
        if (!top || v > top.value) top = { name: m.name, id: m.id, value: v };
      }
      return top;
    };
    const weighed = members.filter((m) => m.series.some((p) => p.week === w));
    return {
      week: w,
      weighedCount: weighed.length,
      memberCount: members.length,
      // Awards are percentages, like the leaderboard — which also means they never
      // put a member's absolute weight on a shared card.
      biggestDrop: best((m) => {
        const d = dropAt(m, w);
        return d === null || m.startKg <= 0 ? null : (d / m.startKg) * 100;
      }),
      mostSteps: best((m) => m.stepWeeks[w] || 0),
      // Beat your own previous week — rewards turning things around, not just size.
      mostImproved: best((m) => {
        const now = dropAt(m, w);
        const before = dropAt(m, w - 1);
        if (now === null || before === null || m.startKg <= 0) return null;
        return ((now - before) / m.startKg) * 100;
      }),
      beatPace: weighed
        .filter((m) => m.series.find((p) => p.week === w).kg <= m.goalLine[w] + 0.02)
        .map((m) => m.name),
    };
  };

  const awards = awardsFor(recapWeek);

  // Ties share the better rank, matching how people read a leaderboard.
  const rank = (key) => {
    const sorted = members.slice().sort((a, b) => b[key] - a[key]);
    const out = {};
    let lastVal = null;
    let lastRank = 0;
    sorted.forEach((m, i) => {
      const r = m[key] === lastVal ? lastRank : i + 1;
      out[m.id] = r;
      lastVal = m[key];
      lastRank = r;
    });
    return out;
  };

  return {
    config: {
      groupName: cfg.groupName,
      startDate: cfg.startDate,
      targetDate: cfg.targetDate,
      goalPct: cfg.goalPct,
      weeklyStepTarget: cfg.weeklyStepTarget,
      totalWeeks: cfg.totalWeeks,
      currentWeek: cfg.currentWeek,
      rawWeek: cfg.rawWeek,
      started: cfg.started,
      finished: cfg.finished,
      today: cfg.today,
      weeks: Array.from({ length: cfg.totalWeeks }, (_, w) => ({
        week: w,
        start: cfg.weekStart(w),
        end: cfg.weekEnd(w),
        weighInDay: cfg.weighInDay(w),
        days: cfg.periodDays(w),
      })),
      currentWeekStart: cfg.weekStart(cfg.currentWeek),
      lastDay: cfg.lastDay,
      totalDays: cfg.totalDays,
      currentWeekEnd: cfg.weekEnd(cfg.currentWeek),
    },
    members,
    group,
    awards,
    ranks: {
      weight: rank('totalLostPct'),
      stepsWeek: rank('thisWeekSteps'),
      stepsTotal: rank('totalSteps'),
    },
  };
}

module.exports = { config, buildState, toKg, fromKg, KG_PER_LB, todayISO, dayNum, isoOf, clamp };
