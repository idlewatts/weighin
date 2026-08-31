'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const D = require('./db');
const M = require('./metrics');

/* Port and host: --port=3000 on the command line wins, then PORT / HOST in the
   environment, then the defaults. */
const argOf = (name) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const PORT = Number(argOf('port') || process.env.PORT || 8080);
const HOST = argOf('host') || process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const YEAR = 60 * 60 * 24 * 365;
const COLORS = 8;                       // categorical palette slots

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */

const json = (res, code, body) => {
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1e6) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });

const parseCookies = (header) => {
  const out = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
};

/* Was this request served over HTTPS? Behind a tunnel or reverse proxy the TLS is
   terminated upstream, so the only signal is the forwarded header. Trusting it is
   safe here because it can only ever *add* the Secure flag — a spoofed value locks
   the sender out of their own session rather than weakening anyone else's. */
const isHttps = (req) =>
  req.socket.encrypted === true ||
  String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';

const sessionCookie = (req, token, maxAge) =>
  `wi_sess=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
  (isHttps(req) ? '; Secure' : '');

const setCookie = (req, res, token) =>
  res.setHeader('Set-Cookie', sessionCookie(req, token, YEAR));

const clearCookie = (req, res) =>
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));

/* Who is this request really from? Directly exposed, that is the socket address.
   Behind a proxy every request appears to come from the proxy, which would put the
   whole group in one rate-limit bucket — so honour the forwarded address, but only
   when explicitly told to, since the header is trivially spoofed otherwise. */
const hasFlag = (name) => process.argv.slice(2).includes(`--${name}`);
const TRUST_PROXY =
  hasFlag('trust-proxy') || argOf('trust-proxy') === '1' || process.env.TRUST_PROXY === '1';

const clientIp = (req) => {
  if (TRUST_PROXY) {
    const fwd = req.headers['cf-connecting-ip'] ||
      String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v) => typeof v === 'string' && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v));
const num = (v) => (typeof v === 'number' ? v : Number(v));
const finite = (v) => Number.isFinite(num(v));

/* Brute-force brake on the group password: per-IP, in memory. */
const attempts = new Map();
const throttled = (ip) => {
  const a = attempts.get(ip);
  if (!a) return false;
  if (Date.now() - a.first > 15 * 60_000) {
    attempts.delete(ip);
    return false;
  }
  return a.count >= 12;
};
const noteAttempt = (ip) => {
  const a = attempts.get(ip);
  if (!a || Date.now() - a.first > 15 * 60_000) attempts.set(ip, { first: Date.now(), count: 1 });
  else a.count += 1;
};

const isConfigured = () => D.getSetting('pw_hash') !== null;

/* ------------------------------------------------------------------ *
 * auth context
 * ------------------------------------------------------------------ */

function context(req) {
  const token = parseCookies(req.headers.cookie).wi_sess;
  const session = D.getSession(token);
  const user = session && session.user_id
    ? D.db.prepare('SELECT id, name, color_slot, unit, start_kg, is_admin, goal_kg, step_goal, avatar_at, created_at, private_weights, (avatar IS NOT NULL) AS has_avatar FROM users WHERE id = ?').get(session.user_id)
    : null;
  return { token, session, user };
}

/* Shape the state for one viewer: their own private goals, nobody else's. */
function stateFor(user) {
  const state = M.buildState();
  const me = user ? state.members.find((m) => m.id === user.id) : null;
  if (me) {
    const personalTargetKg = user.goal_kg;
    const personalStepGoal = user.step_goal;
    me.private = {
      unit: user.unit,
      personalTargetKg: personalTargetKg || null,
      personalStepGoal: personalStepGoal || null,
      personalRemaining: personalTargetKg ? me.currentKg - personalTargetKg : null,
      personalProgressPct:
        personalTargetKg && me.startKg > personalTargetKg
          ? M.clamp(((me.startKg - me.currentKg) / (me.startKg - personalTargetKg)) * 100, 0, 100)
          : null,
      personalPerWeek:
        personalTargetKg && me.weeksLeft > 0
          ? (me.currentKg - personalTargetKg) / me.weeksLeft
          : null,
      personalStepPct:
        personalStepGoal > 0 ? (me.thisWeekSteps / personalStepGoal) * 100 : null,
      hitPersonalStepGoal: personalStepGoal > 0 ? me.thisWeekSteps >= personalStepGoal : null,
    };
  }

  // The viewer's own step history, sparse, for the whole challenge — they can log or
  // correct any past day, not just the current week.
  let myStepDays = {};
  if (user) {
    for (const r of D.db.prepare('SELECT day, count FROM steps WHERE user_id = ?').all(user.id)) {
      myStepDays[r.day] = r.count;
    }
  }

  return {
    ...state,
    me: me || null,
    myStepDays,
    viewerUnit: user ? user.unit : 'lb',
    isAdmin: user ? !!user.is_admin : false,
  };
}

/* ------------------------------------------------------------------ *
 * API
 * ------------------------------------------------------------------ */

async function api(req, res, url) {
  const route = url.pathname.replace(/^\/api/, '') || '/';
  const method = req.method;
  const ip = clientIp(req);
  const ctx = context(req);
  const body = method === 'POST' ? await readBody(req) : {};

  /* ---- public: what does the client need to show? ---- */
  if (route === '/bootstrap' && method === 'GET') {
    // Nothing identifying before the password: a stranger with the URL learns only
    // that something private lives here, not whose it is or what it is for.
    return json(res, 200, {
      configured: isConfigured(),
      gated: !!ctx.session,
      signedIn: !!ctx.user,
      ...(ctx.session ? { groupName: D.getSetting('group_name') || 'Weigh-In' } : {}),
    });
  }

  /* ---- first-run setup: only allowed while no password exists ---- */
  if (route === '/bootstrap' && method === 'POST') {
    if (isConfigured()) return json(res, 409, { error: 'Already set up.' });
    const { groupName, password, startDate, targetDate, goalPct, weeklyStepTarget } = body;
    if (!password || String(password).length < 6)
      return json(res, 400, { error: 'Group password must be at least 6 characters.' });
    if (!isDate(startDate) || !isDate(targetDate))
      return json(res, 400, { error: 'Start and target dates are required.' });
    if (M.dayNum(targetDate) - M.dayNum(startDate) < 7)
      return json(res, 400, { error: 'The target date must be at least a week after the start.' });
    if (!finite(goalPct) || num(goalPct) <= 0 || num(goalPct) > 50)
      return json(res, 400, { error: 'Group goal must be between 0 and 50 percent.' });

    const { salt, hash } = D.hashPassword(String(password));
    D.setSetting('pw_salt', salt);
    D.setSetting('pw_hash', hash);
    D.setSetting('group_name', String(groupName || 'Weigh-In').slice(0, 60));
    D.setSetting('start_date', startDate);
    D.setSetting('target_date', targetDate);
    D.setSetting('goal_pct', num(goalPct));
    D.setSetting('weekly_step_target', Math.max(0, Math.round(num(weeklyStepTarget) || 70000)));

    const token = D.createSession(null);
    setCookie(req, res, token);
    return json(res, 200, { ok: true });
  }

  /* ---- gate: the shared group password ---- */
  if (route === '/gate' && method === 'POST') {
    if (!isConfigured()) return json(res, 409, { error: 'Not set up yet.' });
    if (throttled(ip))
      return json(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    const ok = D.verifyPassword(
      String(body.password || ''),
      D.getSetting('pw_salt'),
      D.getSetting('pw_hash')
    );
    if (!ok) {
      noteAttempt(ip);
      return json(res, 401, { error: 'Wrong password.' });
    }
    attempts.delete(ip);
    const token = D.createSession(null);
    setCookie(req, res, token);
    return json(res, 200, { ok: true });
  }

  /* everything below needs at least the gate */
  if (!ctx.session) return json(res, 401, { error: 'gate' });

  /* ---- a member's photo; any gated visitor can see the group's faces ---- */
  if (method === 'GET' && route.startsWith('/avatar/')) {
    const id = Number(route.slice(8));
    const row = Number.isInteger(id)
      ? D.db.prepare('SELECT avatar FROM users WHERE id = ?').get(id)
      : null;
    if (!row || !row.avatar) {
      res.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    const buf = Buffer.from(row.avatar);
    const isPng = buf.slice(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    res.writeHead(200, {
      'Content-Type': isPng ? 'image/png' : 'image/jpeg',
      'Content-Length': buf.length,
      // Safe to cache hard: the client appends ?v=<updated-at>, so a new photo is
      // a new URL.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
    return;
  }

  /* ---- who is already in the group (names only, for "that's me") ---- */
  if (route === '/roster' && method === 'GET') {
    const rows = D.db.prepare('SELECT id, name, color_slot, avatar_at, (avatar IS NOT NULL) AS has_avatar FROM users ORDER BY id').all();
    return json(res, 200, {
      members: rows.map((r) => ({ id: r.id, name: r.name, colorSlot: r.color_slot, hasAvatar: !!r.has_avatar, avatarAt: r.avatar_at || null })),
      config: M.buildState().config,
    });
  }

  /* ---- join: create a profile and claim this browser ---- */
  if (route === '/join' && method === 'POST') {
    const name = String(body.name || '').trim().slice(0, 40);
    const unit = body.unit === 'kg' ? 'kg' : 'lb';
    if (name.length < 2) return json(res, 400, { error: 'Please enter your name.' });
    if (!finite(body.startWeight) || num(body.startWeight) <= 0)
      return json(res, 400, { error: 'Please enter a valid starting weight.' });

    const startKg = M.toKg(num(body.startWeight), unit);
    if (startKg < 25 || startKg > 400)
      return json(res, 400, { error: 'That starting weight looks off. Please check it.' });

    const taken = D.db.prepare('SELECT id FROM users WHERE lower(name) = lower(?)').get(name);
    if (taken) return json(res, 409, { error: 'Someone in the group already uses that name.' });

    const count = D.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const slot = count % COLORS;
    const now = new Date().toISOString();
    const info = D.db
      .prepare(
        `INSERT INTO users(name, color_slot, unit, start_kg, is_admin, created_at)
         VALUES(?, ?, ?, ?, ?, ?)`
      )
      .run(name, slot, unit, startKg, count === 0 ? 1 : 0, now);

    const userId = Number(info.lastInsertRowid);

    // The starting weight IS the first weigh-in — it is your weight on the start
    // date, which is week 1's weigh-in day. Recording it as one means nobody has
    // to type the same number twice, and it guarantees every member is measured
    // from the same moment rather than from a floating baseline.
    const cfg = M.config();
    if (cfg.started) {
      D.db
        .prepare(
          `INSERT INTO weights(user_id, day, kg, logged_at) VALUES(?,?,?,?)
           ON CONFLICT(user_id, day) DO NOTHING`
        )
        .run(userId, cfg.weekStart(0), startKg, now);
    }

    D.bindSession(ctx.token, userId);
    return json(res, 200, { ok: true, userId });
  }

  /* ---- claim an existing profile on a new device ---- */
  if (route === '/claim' && method === 'POST') {
    const user = D.db.prepare('SELECT id FROM users WHERE id = ?').get(num(body.userId));
    if (!user) return json(res, 404, { error: 'No such member.' });
    D.bindSession(ctx.token, user.id);
    return json(res, 200, { ok: true });
  }

  if (route === '/signout' && method === 'POST') {
    D.dropSession(ctx.token);
    clearCookie(req, res);
    return json(res, 200, { ok: true });
  }

  /* everything below needs an identified member */
  if (!ctx.user) return json(res, 401, { error: 'identify' });
  const me = ctx.user;

  if (route === '/state' && method === 'GET') {
    return json(res, 200, stateFor(me));
  }

  /* ---- log a weigh-in ---- */
  if (route === '/weight' && method === 'POST') {
    const cfg = M.config();
    if (!finite(body.weight) || num(body.weight) <= 0)
      return json(res, 400, { error: 'Please enter a valid weight.' });
    const kg = M.toKg(num(body.weight), me.unit);
    if (kg < 25 || kg > 400) return json(res, 400, { error: 'That weight looks off. Please check it.' });
    // Typo guard: nobody moves 40% of their body weight inside one challenge, and a
    // single bad entry would distort every chart and leaderboard for the whole group.
    if (kg > me.start_kg * 1.4 || kg < me.start_kg * 0.6) {
      const lo = M.fromKg(me.start_kg * 0.6, me.unit);
      const hi = M.fromKg(me.start_kg * 1.4, me.unit);
      return json(res, 400, {
        error: `That is a long way from your starting weight. Expected something between `
          + `${lo.toFixed(0)} and ${hi.toFixed(0)} ${me.unit}. Fix your starting weight in Settings if it is wrong.`,
      });
    }

    // Any day inside the challenge. Days that land on a week boundary are that
    // week's official weigh-in; the rest are extra readings.
    // Omitting the day means today. Sending a malformed one is a mistake, and
    // silently writing it to today would put the reading on the wrong date.
    if (body.day !== undefined && !isDate(body.day))
      return json(res, 400, { error: "That is not a valid date." });
    const day = body.day === undefined ? cfg.today : body.day;
    if (day > cfg.today) return json(res, 400, { error: 'That day has not happened yet.' });
    // Valid from the start date through the final weigh-in, which is a week past
    // the last week's start.
    const off = cfg.offsetOf(day);
    if (off < 0 || off > cfg.totalWeeks * 7)
      return json(res, 400, { error: 'That day is outside the challenge.' });

    D.db
      .prepare(
        `INSERT INTO weights(user_id, day, kg, logged_at) VALUES(?,?,?,?)
         ON CONFLICT(user_id, day) DO UPDATE SET kg = excluded.kg, logged_at = excluded.logged_at`
      )
      .run(me.id, day, kg, new Date().toISOString());
    return json(res, 200, stateFor(me));
  }

  if (route === '/weight/delete' && method === 'POST') {
    if (!isDate(body.day)) return json(res, 400, { error: 'Which day?' });
    D.db.prepare('DELETE FROM weights WHERE user_id = ? AND day = ?').run(me.id, body.day);
    return json(res, 200, stateFor(me));
  }

  /* ---- log steps for a day ---- */
  if (route === '/steps' && method === 'POST') {
    const cfg = M.config();
    // Omitting the day means today. Sending a malformed one is a mistake, and
    // silently writing it to today would put the reading on the wrong date.
    if (body.day !== undefined && !isDate(body.day))
      return json(res, 400, { error: "That is not a valid date." });
    const day = body.day === undefined ? cfg.today : body.day;
    if (!finite(body.count) || num(body.count) < 0)
      return json(res, 400, { error: 'Please enter a valid step count.' });
    const count = Math.round(num(body.count));
    if (count > 300000) return json(res, 400, { error: 'That step count looks off.' });
    if (day > cfg.today) return json(res, 400, { error: 'That day has not happened yet.' });
    const w = cfg.weekOfDay(day);
    if (w < 0 || w >= cfg.totalWeeks)
      return json(res, 400, { error: 'That day is outside the challenge.' });

    if (count === 0) {
      D.db.prepare('DELETE FROM steps WHERE user_id = ? AND day = ?').run(me.id, day);
    } else {
      D.db
        .prepare(
          `INSERT INTO steps(user_id, day, count) VALUES(?,?,?)
           ON CONFLICT(user_id, day) DO UPDATE SET count = excluded.count`
        )
        .run(me.id, day, count);
    }
    return json(res, 200, stateFor(me));
  }

  /* ---- profile photo ---- */
  if (route === '/avatar' && method === 'POST') {
    if (body.remove) {
      D.db.prepare('UPDATE users SET avatar = NULL, avatar_at = NULL WHERE id = ?').run(me.id);
      return json(res, 200, stateFor(D.db.prepare('SELECT id, name, color_slot, unit, start_kg, is_admin, goal_kg, step_goal, avatar_at, created_at, private_weights, (avatar IS NOT NULL) AS has_avatar FROM users WHERE id = ?').get(me.id)));
    }
    // The browser sends an already-cropped, already-resized JPEG. Anything larger
    // than this is not something our own client produced.
    const raw = String(body.image || '');
    const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(raw);
    if (!m) return json(res, 400, { error: 'That image could not be read. Try a JPEG or PNG.' });
    let buf;
    try { buf = Buffer.from(m[2], 'base64'); } catch { buf = null; }
    if (!buf || !buf.length) return json(res, 400, { error: 'That image could not be read.' });
    if (buf.length > 200 * 1024)
      return json(res, 400, { error: 'That photo is too large. Please pick a smaller one.' });

    // Don't take the client's word for the type — check the actual bytes.
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (!isJpeg && !isPng)
      return json(res, 400, { error: 'That file is not a JPEG or PNG.' });

    D.db.prepare('UPDATE users SET avatar = ?, avatar_at = ? WHERE id = ?')
      .run(buf, new Date().toISOString(), me.id);
    return json(res, 200, stateFor(D.db.prepare('SELECT id, name, color_slot, unit, start_kg, is_admin, goal_kg, step_goal, avatar_at, created_at, private_weights, (avatar IS NOT NULL) AS has_avatar FROM users WHERE id = ?').get(me.id)));
  }

  /* ---- private personal goals + display unit ---- */
  if (route === '/me' && method === 'POST') {
    const patch = [];
    const args = [];

    if (body.unit !== undefined) {
      patch.push('unit = ?');
      args.push(body.unit === 'kg' ? 'kg' : 'lb');
    }
    if (body.name !== undefined) {
      const name = String(body.name).trim().slice(0, 40);
      if (name.length < 2) return json(res, 400, { error: 'Name is too short.' });
      const taken = D.db
        .prepare('SELECT id FROM users WHERE lower(name) = lower(?) AND id <> ?')
        .get(name, me.id);
      if (taken) return json(res, 409, { error: 'Someone already uses that name.' });
      patch.push('name = ?');
      args.push(name);
    }
    if (body.privateWeights !== undefined) {
      patch.push('private_weights = ?');
      args.push(body.privateWeights ? 1 : 0);
    }

    let newStartKg = null;
    if (body.startWeight !== undefined) {
      if (!finite(body.startWeight)) return json(res, 400, { error: 'Invalid starting weight.' });
      const kg = M.toKg(num(body.startWeight), body.unit === 'kg' ? 'kg' : me.unit);
      if (kg < 25 || kg > 400) return json(res, 400, { error: 'That starting weight looks off.' });
      patch.push('start_kg = ?');
      args.push(kg);
      newStartKg = kg;
    }
    if (body.personalTargetWeight !== undefined) {
      if (body.personalTargetWeight === null || body.personalTargetWeight === '') {
        patch.push('goal_kg = NULL');
      } else {
        if (!finite(body.personalTargetWeight))
          return json(res, 400, { error: 'Invalid personal target.' });
        const kg = M.toKg(num(body.personalTargetWeight), body.unit === 'kg' ? 'kg' : me.unit);
        if (kg < 25 || kg > 400) return json(res, 400, { error: 'That personal target looks off.' });
        patch.push('goal_kg = ?');
        args.push(kg);
      }
    }
    if (body.personalStepGoal !== undefined) {
      if (body.personalStepGoal === null || body.personalStepGoal === '') {
        patch.push('step_goal = NULL');
      } else {
        if (!finite(body.personalStepGoal) || num(body.personalStepGoal) < 0)
          return json(res, 400, { error: 'Invalid step goal.' });
        patch.push('step_goal = ?');
        args.push(Math.round(num(body.personalStepGoal)));
      }
    }

    if (patch.length) {
      args.push(me.id);
      D.db.prepare(`UPDATE users SET ${patch.join(', ')} WHERE id = ?`).run(...args);
    }

    // Starting weight and week 1's weigh-in are the same reading, so keep them
    // together — correcting one without the other is how a leaderboard quietly
    // starts measuring people from different moments.
    if (newStartKg !== null) {
      const cfg = M.config();
      if (cfg.started) {
        D.db
          .prepare(
            `INSERT INTO weights(user_id, day, kg, logged_at) VALUES(?,?,?,?)
             ON CONFLICT(user_id, day) DO UPDATE SET kg = excluded.kg, logged_at = excluded.logged_at`
          )
          .run(me.id, cfg.weekStart(0), newStartKg, new Date().toISOString());
      }
    }
    const fresh = D.db.prepare('SELECT id, name, color_slot, unit, start_kg, is_admin, goal_kg, step_goal, avatar_at, created_at, private_weights, (avatar IS NOT NULL) AS has_avatar FROM users WHERE id = ?').get(me.id);
    return json(res, 200, stateFor(fresh));
  }

  /* ---- admin: group settings ---- */
  if (route === '/admin/config' && method === 'POST') {
    if (!me.is_admin) return json(res, 403, { error: 'Only the group admin can change this.' });
    const { groupName, startDate, targetDate, goalPct, weeklyStepTarget, password } = body;

    if (groupName !== undefined) D.setSetting('group_name', String(groupName).slice(0, 60));
    if (startDate !== undefined) {
      if (!isDate(startDate)) return json(res, 400, { error: 'Invalid start date.' });
      D.setSetting('start_date', startDate);
    }
    if (targetDate !== undefined) {
      if (!isDate(targetDate)) return json(res, 400, { error: 'Invalid target date.' });
      D.setSetting('target_date', targetDate);
    }
    const s = D.getSetting('start_date');
    const t = D.getSetting('target_date');
    if (M.dayNum(t) - M.dayNum(s) < 7)
      return json(res, 400, { error: 'The target date must be at least a week after the start.' });
    if (goalPct !== undefined) {
      if (!finite(goalPct) || num(goalPct) <= 0 || num(goalPct) > 50)
        return json(res, 400, { error: 'Group goal must be between 0 and 50 percent.' });
      D.setSetting('goal_pct', num(goalPct));
    }
    if (weeklyStepTarget !== undefined) {
      if (!finite(weeklyStepTarget) || num(weeklyStepTarget) < 0)
        return json(res, 400, { error: 'Invalid weekly step target.' });
      D.setSetting('weekly_step_target', Math.round(num(weeklyStepTarget)));
    }
    if (password) {
      if (String(password).length < 6)
        return json(res, 400, { error: 'Group password must be at least 6 characters.' });
      const { salt, hash } = D.hashPassword(String(password));
      D.setSetting('pw_salt', salt);
      D.setSetting('pw_hash', hash);
      // Everyone else has to re-enter the new password; keep this admin signed in.
      D.db.prepare('DELETE FROM sessions WHERE token <> ?').run(ctx.token);
    }
    return json(res, 200, stateFor(me));
  }

  if (route === '/admin/remove' && method === 'POST') {
    if (!me.is_admin) return json(res, 403, { error: 'Only the group admin can do that.' });
    const id = num(body.userId);
    if (id === me.id) return json(res, 400, { error: 'You cannot remove yourself.' });
    D.db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return json(res, 200, stateFor(me));
  }

  return json(res, 404, { error: 'Unknown endpoint.' });
}

/* ------------------------------------------------------------------ *
 * static files
 * ------------------------------------------------------------------ */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      // Unknown path: hand back the app shell so the client router can decide.
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, shell) => {
        if (e2) {
          res.writeHead(404).end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' });
        res.end(shell);
      });
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

/* ------------------------------------------------------------------ *
 * server
 * ------------------------------------------------------------------ */

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((err) => {
      console.error('[api]', req.method, url.pathname, err.message);
      if (!res.headersSent) json(res, 500, { error: err.message || 'Server error.' });
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end('Method not allowed');
    return;
  }
  serveStatic(req, res, url);
});

server.listen(PORT, HOST, () => {
  const name = D.getSetting('group_name');
  console.log('');
  console.log(`  ${name ? name + ' - ' : ''}WeighIn is running`);
  console.log(`  Local:    http://localhost:${PORT}`);
  for (const [iface, addrs] of Object.entries(require('node:os').networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  Network:  http://${a.address}:${PORT}   (${iface})`);
    }
  }
  console.log(`  Data:     ${D.DB_PATH}`);
  if (!isConfigured()) console.log('  Status:   not set up yet - open the page to create the group');
  console.log('');
});
