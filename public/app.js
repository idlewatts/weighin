/* =========================================================================
   WeighIn — client
   ========================================================================= */
'use strict';

const KG_PER_LB = 0.45359237;
const SVGNS = 'http://www.w3.org/2000/svg';
const MAX_OVERLAY_SERIES = 8;   // palette slots; past this we switch to small multiples
const LABEL_LIMIT = 7;          // past this the legend carries identity on its own

/* ---------------------------- dom helpers ---------------------------- */

function add(parent, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false || k === '') continue;
    parent.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

function make(ns, tag, props, kids) {
  const e = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') ns ? e.setAttribute('class', v) : (e.className = v);
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
  }
  add(e, kids);
  return e;
}

const h = (tag, props, ...kids) => make(null, tag, props, kids);
const s = (tag, props, ...kids) => make(SVGNS, tag, props, kids);

const icon = (path, size = 13, rotate = 0) =>
  s('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
             stroke: 'currentColor', 'stroke-width': 2.4,
             'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
             style: rotate ? `transform:rotate(${rotate}deg)` : null },
    s('path', { d: path }));

const ICON = {
  check: 'M20 6 9 17l-5-5',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  clock: 'M12 6v6l4 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  down: 'M12 5v14M19 12l-7 7-7-7',
  up: 'M12 19V5M5 12l7-7 7 7',
  chev: 'M9 18l6-6-6-6',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a2 2 0 1 1-4 0V21a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4V3a2 2 0 1 1 4 0v.2A1.7 1.7 0 0 0 17 4.4l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4Z',
  sun: 'M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
  sparkle: 'M11 3.5 12.8 8l4.5 1.8-4.5 1.8L11 16l-1.8-4.4L4.7 9.8 9.2 8 11 3.5ZM18 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z',
  shoe: 'M4 17h10a4 4 0 0 0 4-4V8a3 3 0 0 0-6 0v3M4 17v3h13M7 11h.01M9.5 9h.01',
  trophy: 'M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4ZM7 6H5a2 2 0 0 0 2 4M17 6h2a2 2 0 0 1-2 4',
  scale: 'M8 21h8M12 3v18M4 7h16M7 7l-3 6h6L7 7ZM17 7l-3 6h6l-3-6Z',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
};

/* ---------------------------- formatting ---------------------------- */

let ST = null;                                        // latest server state
const unit = () => (ST && ST.viewerUnit) || 'lb';

/* Members can opt to keep their absolute weights off the shared views. Their
   percentage, rank, streaks and steps all stay visible — only the raw numbers
   are withheld, and never from themselves. */
const weightsHidden = (m) => !!m.privateWeights && !(ST.me && m.id === ST.me.id);
const anyHidden = () => (ST.members || []).some(weightsHidden);
const fromKg = (kg, u = unit()) => (u === 'kg' ? kg : kg / KG_PER_LB);
const toKg = (v, u = unit()) => (u === 'kg' ? Number(v) : Number(v) * KG_PER_LB);

const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const wt = (kg) => n1(fromKg(kg));
const wtu = (kg) => `${n1(fromKg(kg))} ${unit()}`;
const pct1 = (v) => `${(Math.round(v * 10) / 10).toFixed(1)}%`;
const int = (v) => Math.round(v).toLocaleString();
const compact = (v) =>
  v >= 1000 ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '')}k` : String(Math.round(v));

/* A weight change, signed the way a scale reads: down is negative. */
function delta(kgLost, withUnit = true) {
  const v = fromKg(Math.abs(kgLost));
  if (Math.abs(v) < 0.05) return withUnit ? `0.0 ${unit()}` : '0.0';
  const sign = kgLost > 0 ? '−' : '+';
  return `${sign}${n1(v)}${withUnit ? ' ' + unit() : ''}`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const parseISO = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const dshort = (iso) => {
  const d = parseISO(iso);
  return `${MON[d.getMonth()]} ${d.getDate()}`;
};
const dow = (iso) => DOW[parseISO(iso).getDay()];
const initials = (name) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const seriesVar = (slot) => `var(--series-${(slot % 8) + 1})`;
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);

/* ---------------------------- api ---------------------------- */

async function api(path, body) {
  const res = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { code: data.error, status: res.status });
  return data;
}

/* ---------------------------- app state ---------------------------- */

const UI = {
  screen: 'loading',      // loading | setup | gate | identify | app
  tab: localStorage.getItem('wi.tab') || 'me',
  chartMode: 'pct',       // pct | weight
  chartTable: false,
  raceScope: 'week',      // week | total
  hidden: new Set(),      // series toggled off in the legend
  boot: null,
  roster: null,
  modal: null,
};

const root = document.getElementById('root');
/* Three themes, cycled in order. Before the viewer picks one, the OS setting
   decides, and no attribute is stamped at all. */
const THEMES = ['light', 'dark', 'fae'];
const THEME_LABEL = { light: 'Light', dark: 'Dark', fae: 'Fae' };
const THEME_META = { light: '#f7f5f1', dark: '#100f0d', fae: '#14101c' };

const currentTheme = () =>
  document.documentElement.dataset.theme ||
  (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const nextTheme = () => THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];

const setTheme = (t) => {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('wi.theme', t);
  // Keep the browser chrome in step; the static meta tags only know light/dark.
  for (const el of document.querySelectorAll('meta[name="theme-color"]')) el.remove();
  document.head.append(
    Object.assign(document.createElement('meta'), { name: 'theme-color', content: THEME_META[t] })
  );
};

const savedTheme = localStorage.getItem('wi.theme');
if (savedTheme && THEMES.includes(savedTheme)) document.documentElement.dataset.theme = savedTheme;

function render() {
  const scroll = window.scrollY;
  root.replaceChildren(view());
  // Modals live outside `root`, so clear the previous one by hand.
  document.querySelectorAll('.backdrop').forEach((n) => n.remove());
  if (UI.modal) document.body.append(UI.modal());
  window.scrollTo(0, scroll);
}

/* One Escape handler for the lifetime of the page. */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && UI.modal) { UI.modal = null; render(); }
});

function view() {
  switch (UI.screen) {
    case 'setup': return screenSetup();
    case 'gate': return screenGate();
    case 'identify': return screenIdentify();
    case 'app': return screenApp();
    default: return h('div', { class: 'gate' }, h('p', { class: 'muted', text: 'Loading…' }));
  }
}

async function boot() {
  try {
    UI.boot = await api('/bootstrap');
    if (!UI.boot.configured) { UI.screen = 'setup'; return render(); }
    if (!UI.boot.gated) { UI.screen = 'gate'; return render(); }
    if (!UI.boot.signedIn) { await loadRoster(); UI.screen = 'identify'; return render(); }
    await refresh();
    UI.screen = 'app';
    render();
  } catch (err) {
    root.replaceChildren(
      h('div', { class: 'gate' },
        h('div', { class: 'gate-card' },
          h('h1', { text: 'Cannot reach the server' }),
          h('p', { class: 'lede', text: err.message })))
    );
  }
}

async function refresh() { ST = await api('/state'); }
async function loadRoster() { UI.roster = await api('/roster'); }

/* Wrap an action: show its error inline, re-render on success. */
function guard(el, fn) {
  return async (ev) => {
    ev?.preventDefault?.();
    const box = el();
    const btns = box ? box.querySelectorAll('button') : [];
    btns.forEach((b) => (b.disabled = true));
    const old = box?.querySelector('.err');
    if (old) old.remove();
    try {
      await fn();
    } catch (err) {
      btns.forEach((b) => (b.disabled = false));
      if (box) box.append(h('div', { class: 'err' }, icon(ICON.alert, 14), h('span', { text: err.message })));
      else alert(err.message);
    }
  };
}

/* =========================================================================
   Screen: first-run setup
   ========================================================================= */

function screenSetup() {
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const plus = (days) => { const d = new Date(today); d.setDate(d.getDate() + days); return iso(d); };

  const f = {};
  const card = h('div', { class: 'gate-card' });
  const submit = guard(() => card, async () => {
    await api('/bootstrap', {
      groupName: f.name.value.trim() || 'The Group',
      password: f.pw.value,
      startDate: f.start.value,
      targetDate: f.target.value,
      goalPct: Number(f.goal.value),
      weeklyStepTarget: Number(f.steps.value),
    });
    UI.boot = await api('/bootstrap');
    await loadRoster();
    UI.screen = 'identify';
    render();
  });

  add(card, [
    h('div', { class: 'mark' }, icon(ICON.scale, 22)),
    h('h1', { text: 'Set up your group' }),
    h('p', { class: 'lede', text: 'You are the first one here, so you get to pick the rules. You can change all of this later.' }),
    h('form', { onsubmit: submit },
      h('label', { class: 'field' }, h('span', { text: 'Group name' }),
        (f.name = h('input', { type: 'text', placeholder: 'e.g. Summer Cut', maxlength: '60', required: true }))),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', { text: 'Start date' }),
          (f.start = h('input', { type: 'date', value: iso(today), required: true }))),
        h('label', { class: 'field' }, h('span', { text: 'Target date' }),
          (f.target = h('input', { type: 'date', value: plus(84), required: true })))),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', { text: 'Group goal' }),
          (f.goal = h('input', { type: 'number', value: '3', min: '0.5', max: '50', step: '0.5', required: true })),
          h('span', { class: 'hint', text: '% of body weight, per person' })),
        h('label', { class: 'field' }, h('span', { text: 'Weekly step target' }),
          (f.steps = h('input', { type: 'number', value: '70000', min: '0', step: '1000', required: true })),
          h('span', { class: 'hint', text: '10,000/day = 70,000' }))),
      h('label', { class: 'field' }, h('span', { text: 'Group password' }),
        (f.pw = h('input', { type: 'password', placeholder: 'Everyone will need this', minlength: '6', required: true })),
        h('span', { class: 'hint', text: 'Share it with your friends. At least 6 characters.' })),
      h('button', { class: 'btn wide', type: 'submit', text: 'Create the group' })),
  ]);
  return h('div', { class: 'gate' }, card);
}

/* =========================================================================
   Screen: group password
   ========================================================================= */

function screenGate() {
  const card = h('div', { class: 'gate-card' });
  const input = h('input', { type: 'password', placeholder: 'Group password', required: true, autofocus: true });
  const submit = guard(() => card, async () => {
    await api('/gate', { password: input.value });
    UI.boot = await api('/bootstrap');
    await loadRoster();
    UI.screen = 'identify';
    render();
  });
  add(card, [
    h('div', { class: 'mark' }, icon(ICON.scale, 22)),
    // Deliberately generic — the group's name is revealed only after the password.
    h('h1', { text: 'WeighIn' }),
    h('p', { class: 'lede', text: 'Private group. Enter the password your friend gave you.' }),
    h('form', { onsubmit: submit },
      h('label', { class: 'field' }, input),
      h('button', { class: 'btn wide', type: 'submit', text: 'Continue' })),
  ]);
  return h('div', { class: 'gate' }, card);
}

/* =========================================================================
   Screen: who are you?
   ========================================================================= */

function screenIdentify() {
  const card = h('div', { class: 'gate-card' });
  const cfg = UI.roster?.config;
  const members = UI.roster?.members || [];
  let mode = members.length ? 'pick' : 'new';

  /* The password is the key to the whole thing, so this is the first time anyone
     sees what they have been invited to. Lead with it. */
  const reveal = () => {
    if (!cfg) return null;
    const weeksIn = Math.max(0, Math.min(cfg.currentWeek + 1, cfg.totalWeeks));
    return h('div', { class: 'reveal' },
      h('div', { class: 'reveal-name', text: UI.boot?.groupName || 'The challenge' }),
      h('div', { class: 'reveal-line' },
        h('strong', { text: `${cfg.goalPct}%` }), ' of your body weight, ',
        h('strong', { text: `over ${cfg.totalWeeks} weeks` })),
      h('div', { class: 'chips' },
        h('span', { class: 'chip' }, icon(ICON.clock, 11),
          `${dshort(cfg.startDate)} – ${dshort(cfg.targetDate)}`),
        h('span', { class: 'chip' }, icon(ICON.scale, 11),
          cfg.started ? `week ${weeksIn} of ${cfg.totalWeeks}` : 'not started yet'),
        h('span', { class: 'chip' }, icon(ICON.shoe, 11),
          `${int(cfg.weeklyStepTarget)} steps a week`),
        members.length
          ? h('span', { class: 'chip' }, `${members.length} ${members.length === 1 ? 'member' : 'members'}`)
          : null));
  };

  const draw = () => {
    const kids = [
      h('div', { class: 'mark' }, icon(ICON.scale, 22)),
      reveal(),
      h('h1', { text: mode === 'pick' ? 'Who are you?' : 'Join the group' }),
      h('p', { class: 'lede', text: mode === 'pick'
        ? 'Tap your name. This browser will remember you from now on.'
        : cfg && cfg.started
          ? `Enter what you weighed on ${dshort(cfg.startDate)}. That becomes your week 1 weigh-in, and everyone is measured from the same day.`
          : 'Enter your starting weight to join.' }),
    ];

    if (mode === 'pick') {
      kids.push(
        h('div', { class: 'whoami' },
          members.map((m) =>
            h('button', {
              type: 'button',
              onclick: guard(() => card, async () => {
                await api('/claim', { userId: m.id });
                await refresh();
                UI.screen = 'app';
                render();
              }),
            },
              avatar(m),
              h('span', { text: m.name }),
              h('span', { class: 'arrow' }, icon(ICON.chev, 15))))),
        h('div', { class: 'sep', text: 'or' }),
        h('button', { class: 'btn ghost wide', type: 'button', text: 'I am new here',
          onclick: () => { mode = 'new'; card.replaceChildren(); add(card, draw()); } })
      );
    } else {
      const f = {};
      const unitSel = h('select', null,
        h('option', { value: 'lb', text: 'lb' }),
        h('option', { value: 'kg', text: 'kg' }));
      kids.push(
        h('form', { onsubmit: guard(() => card, async () => {
          await api('/join', {
            name: f.name.value.trim(),
            startWeight: Number(f.w.value),
            unit: unitSel.value,
          });
          await refresh();
          UI.screen = 'app';
          render();
        }) },
          h('label', { class: 'field' }, h('span', { text: 'Your name' }),
            (f.name = h('input', { type: 'text', maxlength: '40', required: true, placeholder: 'First name is fine' }))),
          h('div', { class: 'row' },
            h('label', { class: 'field' }, h('span', { text: 'Starting weight' }),
              (f.w = h('input', { type: 'number', step: '0.1', min: '1', required: true, placeholder: '0.0' }))),
            h('label', { class: 'field', style: 'max-width:96px' }, h('span', { text: 'Units' }), unitSel)),
          h('button', { class: 'btn wide', type: 'submit', text: 'Join the group' })),
        members.length
          ? h('button', { class: 'btn ghost wide', type: 'button', style: 'margin-top:9px',
              text: 'Back to the list',
              onclick: () => { mode = 'pick'; card.replaceChildren(); add(card, draw()); } })
          : null
      );
    }
    return kids;
  };

  add(card, draw());
  return h('div', { class: 'gate' }, card);
}

/* =========================================================================
   Screen: the app
   ========================================================================= */

function screenApp() {
  const cfg = ST.config;
  const me = ST.me;
  const needsWeighIn = me && !me.loggedThisWeek && cfg.started && !cfg.finished;

  const tabs = [
    ['me', 'My progress', 'Progress'],
    ['weight', 'Leaderboard'],
    ['steps', 'Step race', 'Steps'],
    ['settings', 'Settings'],
  ];

  const next = nextTheme();
  const THEME_ICON = { light: ICON.sun, dark: ICON.moon, fae: ICON.sparkle };

  const bar = h('div', { class: 'topbar' },
    h('div', { class: 'topbar-inner' },
      h('div', { class: 'brand' },
        h('h1', { text: cfg.groupName }),
        h('span', { class: 'week', text: weekLabel(cfg) })),
      h('div', { class: 'topbar-spacer' }),
      h('button', { class: 'icon-btn theme-btn',
        title: `Switch to ${THEME_LABEL[next]} theme`,
        'aria-label': `Switch to ${THEME_LABEL[next]} theme`,
        onclick: () => { setTheme(next); render(); } },
        icon(THEME_ICON[next], 15)),
      me ? avatar(me) : null));

  const nav = h('div', { class: 'tabs', role: 'tablist' },
    tabs.map(([id, label, short]) =>
      h('button', { class: 'tab', role: 'tab', 'aria-selected': UI.tab === id ? 'true' : 'false',
        onclick: () => { UI.tab = id; localStorage.setItem('wi.tab', id); render(); } },
        short ? [h('span', { class: 'long', text: label }), h('span', { class: 'short', text: short })] : label,
        id === 'me' && needsWeighIn ? h('span', { class: 'dot', title: 'Weigh-in due' }) : null)));

  let body;
  if (UI.tab === 'weight') body = tabWeight();
  else if (UI.tab === 'steps') body = tabSteps();
  else if (UI.tab === 'settings') body = tabSettings();
  else body = tabMe();

  return h('div', null, bar, h('div', { class: 'wrap' }, nav, body));
}

function weekLabel(cfg) {
  if (!cfg.started) {
    const d = daysBetween(cfg.today, cfg.startDate);
    return d === 1 ? 'starts tomorrow' : `starts in ${d} days`;
  }
  if (cfg.finished) return 'challenge complete';
  return `Week ${cfg.currentWeek + 1} of ${cfg.totalWeeks} · ${dshort(cfg.currentWeekStart)}–${dshort(cfg.currentWeekEnd)}`;
}

/* ---------------------------- shared bits ---------------------------- */

function statusPill(m) {
  if (m.onTrack === null) return h('span', { class: 'pill waiting' }, icon(ICON.clock, 12), 'No weigh-in yet');
  if (m.onTrack) return h('span', { class: 'pill good' }, icon(ICON.check, 12), 'On track');
  return h('span', { class: 'pill behind' }, icon(ICON.alert, 12),
    weightsHidden(m) ? 'Behind pace' : `Behind by ${wtu(-m.paceDelta)}`);
}

/* A weight expressed as a share of that member's starting weight, so a hidden
   member's numbers can still be shown in relative terms. */
const asPct = (m, kg) => (m.startKg > 0 ? (kg / m.startKg) * 100 : 0);

function avatar(m, size = '') {
  const cls = `av ${size}`.trim();
  if (!m.hasAvatar) {
    return h('span', { class: cls, style: `background:${seriesVar(m.colorSlot)}`, text: initials(m.name) });
  }
  // Initials sit underneath and show through if the photo ever fails to load.
  return h('span', { class: `${cls} has-photo`, style: `background:${seriesVar(m.colorSlot)}` },
    initials(m.name),
    h('img', {
      src: `/api/avatar/${m.id}?v=${encodeURIComponent(m.avatarAt || '')}`,
      alt: '', loading: 'lazy',
      onerror: (e) => e.target.remove(),
    }));
}

/* Squares off and shrinks a picked photo in the browser, so a 5 MB phone shot
   becomes ~25 KB before it is ever uploaded. */
function prepareAvatar(file, size = 256) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('That file is not an image.'));
    if (file.size > 25 * 1024 * 1024) return reject(new Error('That image is enormous. Please pick a smaller one.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const side = Math.min(img.width, img.height);       // centre crop to a square
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      resolve(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be read.')); };
    img.src = url;
  });
}

/* The six per-person metrics, as stat tiles. */
function metricTiles(m) {
  // With only one weigh-in the comparison is against the starting weight, not a prior week.
  const lastLabel = m.latestWeek === null
    ? 'no weigh-in yet'
    : m.lastWeekLostFromWeek === null
      ? 'Since starting'
      // Name both weeks explicitly — with back-filling in progress the previous
      // entry is often not the immediately preceding week.
      : m.lastWeekLostFromWeek === m.latestWeek - 1
        ? (m.loggedThisWeek ? 'Since last week' : `Week ${m.latestWeek + 1} vs ${m.latestWeek}`)
        : `Week ${m.latestWeek + 1} vs week ${m.lastWeekLostFromWeek + 1}`;

  /* For a member keeping their weights private, every figure is shown in relative
     terms instead — percentage of body weight, and percentage points against the
     pace line. Nothing is blanked out, so the card still reads as a full picture. */
  const hid = weightsHidden(m);
  const amount = (kg) => hid
    ? h('div', { class: 'tile-value' }, pct1(asPct(m, kg)))
    : h('div', { class: 'tile-value' }, wt(kg), h('small', { text: ' ' + unit() }));
  const signedAmount = (kg) => hid
    ? h('div', { class: 'tile-value' }, (kg > 0.005 ? '−' : kg < -0.005 ? '+' : '') + pct1(Math.abs(asPct(m, kg))))
    : h('div', { class: 'tile-value' }, delta(kg, false), h('small', { text: ' ' + unit() }));

  const tiles = [
    ['Lost in total', amount(m.totalLost),
      h('div', { class: `tile-note ${m.totalLost > 0.05 ? 'pos' : m.totalLost < -0.05 ? 'neg' : ''}` },
        hid ? 'of body weight' : `${pct1(m.totalLostPct)} of body weight`)],

    ['Last week', signedAmount(m.lastWeekLost),
      h('div', { class: `tile-note ${m.lastWeekLost > 0.05 ? 'pos' : m.lastWeekLost < -0.05 ? 'neg' : ''}` }, lastLabel)],

    ['Left until target',
      m.remaining <= 0.02
        ? h('div', { class: 'tile-value', style: 'color:var(--good-text)' }, 'Reached')
        : amount(m.remaining),
      h('div', { class: 'tile-note' },
        m.remaining <= 0.02 ? 'Target hit' : hid ? 'still to go' : `Target ${wtu(m.targetKg)}`)],

    ['Needed per week',
      m.remaining <= 0.02
        ? h('div', { class: 'tile-value', style: 'color:var(--good-text)' }, 'None')
        : amount(Math.max(0, m.requiredPerWeek)),
      h('div', { class: 'tile-note' },
        m.remaining <= 0.02 ? 'target already hit'
          : m.weeksLeft > 0 ? `over ${m.weeksLeft} week${m.weeksLeft === 1 ? '' : 's'} left`
          : 'final week')],

    [`Week ${m.focusWeek + 1} target`,
      m.needForFocus <= 0.02
        ? h('div', { class: 'tile-value', style: 'color:var(--good-text)' }, 'Ahead')
        : amount(m.needForFocus),
      h('div', { class: 'tile-note' },
        m.needForFocus <= 0.02
          ? (hid ? 'already past pace' : `Already past ${wtu(m.focusTarget)}`)
          : (hid ? 'to reach the pace line' : `to reach ${wtu(m.focusTarget)}`))],

    ['Status', h('div', { style: 'padding-top:3px' }, statusPill(m)),
      h('div', { class: 'tile-note' },
        m.latestWeek === null ? 'waiting on a first weigh-in'
          : m.paceDelta >= 0
            ? (hid ? `${pct1(asPct(m, m.paceDelta))} ahead of pace` : `${wtu(m.paceDelta)} ahead of pace`)
            : 'catch-up needed')],
  ];

  return h('div', { class: 'tiles' },
    tiles.map(([label, value, note]) =>
      h('div', { class: 'tile' }, h('div', { class: 'tile-label', text: label }), value, note)));
}

/* =========================================================================
   Tab: my progress
   ========================================================================= */

function tabMe() {
  const cfg = ST.config;
  const me = ST.me;
  const priv = me.private || {};
  const out = [];

  /* --- the reminder --- */
  if (!cfg.started) {
    out.push(h('div', { class: 'banner' },
      h('span', { class: 'av neutral' }, icon(ICON.clock, 15)),
      h('div', { class: 'txt' },
        h('strong', { text: `Kicks off ${dshort(cfg.startDate)}` }),
        h('span', { text: `Your starting weight is locked in at ${wtu(me.startKg)}.` }))));
  } else if (!me.loggedThisWeek && !cfg.finished) {
    // The weigh-in for the week you are in happens at the END of it, so until that
    // day arrives there is nothing to chase.
    const wiDay = cfg.weeks[cfg.currentWeek].weighInDay;
    const due = wiDay <= cfg.today;
    out.push(h('div', { class: due ? 'banner nudge' : 'banner' },
      h('span', { class: 'av neutral', style: due ? 'color:var(--warning)' : '' },
        icon(due ? ICON.alert : ICON.clock, 16)),
      h('div', { class: 'txt' },
        h('strong', { text: due
          ? `Week ${cfg.currentWeek + 1} weigh-in is due`
          : `Week ${cfg.currentWeek + 1} weigh-in is ${dshort(wiDay)}` }),
        h('span', { text: due
          ? `Hit ${wtu(me.thisWeekTarget)} to stay on pace.`
          : `Weigh in on ${dow(wiDay)}. ${wtu(me.thisWeekTarget)} keeps you on pace.` })),
      due ? h('button', { class: 'btn accent', text: 'Log weight', onclick: () => openWeighIn() }) : null));
  } else if (cfg.finished) {
    out.push(h('div', { class: 'banner' },
      h('span', { class: 'av neutral' }, icon(ICON.trophy, 15)),
      h('div', { class: 'txt' },
        h('strong', { text: 'Challenge over' }),
        h('span', { text: `You finished ${wtu(me.totalLost)} down — ${pct1(me.totalLostPct)} of your body weight.` }))));
  } else {
    out.push(h('div', { class: 'banner' },
      h('span', { class: 'av neutral', style: 'color:var(--good)' }, icon(ICON.check, 16)),
      h('div', { class: 'txt' },
        h('strong', { text: `Week ${cfg.currentWeek + 1} logged: ${wtu(me.currentKg)}` }),
        h('span', { text: `Next weigh-in opens ${dshort(cfg.weeks[Math.min(cfg.currentWeek + 1, cfg.totalWeeks - 1)].start)}.` })),
      h('button', { class: 'btn ghost', text: 'Edit', onclick: () => openWeighIn() })));
  }

  /* --- gaps in earlier weeks, so back-filling is discoverable --- */
  const logged = new Set(me.series.map((p) => p.week));
  const gaps = [];
  for (let w = 0; w < cfg.currentWeek; w++) if (!logged.has(w)) gaps.push(w);
  if (gaps.length) {
    out.push(h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('h2', { text: gaps.length === 1 ? 'One earlier week is missing' : `${gaps.length} earlier weeks are missing` }),
        h('span', { class: 'chip', text: 'optional' })),
      h('p', { class: 'card-sub' },
        'If you have those numbers from before, adding them fills in your chart and makes your weekly changes accurate. Tap a week to enter it.'),
      h('div', { class: 'chips' },
        gaps.map((w) =>
          h('button', { class: 'chip', style: 'cursor:pointer',
            title: `Weigh-in ${w + 1} · ${dow(cfg.weeks[w].weighInDay)} ${dshort(cfg.weeks[w].weighInDay)}`,
            onclick: () => openWeighIn(w) },
            icon(ICON.scale, 11), `Week ${w + 1}`)))));
  }

  /* --- hero + tiles --- */
  const rank = ST.ranks.weight[me.id];
  out.push(h('div', { class: 'card' },
    h('div', { style: 'display:flex;align-items:flex-end;gap:22px;flex-wrap:wrap;margin-bottom:18px' },
      h('div', null,
        h('div', { class: 'hero' }, pct1(me.totalLostPct)),
        h('div', { class: 'hero-label', text: `of your body weight gone · ${wtu(me.totalLost)}` })),
      h('div', { style: 'flex:1' }),
      h('div', { style: 'text-align:right' },
        h('div', { style: 'font-size:26px;font-weight:600' },
          `#${rank}`,
          me.rankMove ? h('span', { class: `move ${me.rankMove > 0 ? 'up' : 'down'}`, style: 'font-size:13px' },
            me.rankMove > 0 ? '▲' : '▼', String(Math.abs(me.rankMove))) : null),
        h('div', { class: 'hero-label', text: `of ${ST.group.memberCount} on the board` }))),

    /* who is just ahead, so the gap is a person rather than a percentage */
    chaseLine(me, rank),

    /* streaks — quiet, but they are what gets people back on the scale */
    me.loggedStreak > 1 || me.paceStreak > 1
      ? h('div', { class: 'chips', style: 'margin-bottom:12px' },
          me.loggedStreak > 1
            ? h('span', { class: 'chip' }, icon(ICON.check, 11), `${me.loggedStreak} weeks logged in a row`)
            : null,
          me.paceStreak > 1
            ? h('span', { class: 'chip win' }, icon(ICON.trophy, 11), `${me.paceStreak} weeks on pace`)
            : null)
      : null,
    h('div', { style: 'margin-bottom:6px;display:flex;justify-content:space-between;font-size:12px' },
      h('span', { class: 'muted', text: `Start ${wtu(me.startKg)}` }),
      h('span', { class: 'muted', text: `Group target ${wtu(me.targetKg)}` })),
    h('div', { class: 'meter tall' },
      h('div', { class: `fill ${me.goalProgressPct >= 100 ? 'done' : ''}`, style: `width:${Math.max(1.5, me.goalProgressPct)}%` }),
      h('div', { class: 'goalmark', style: `left:calc(${Math.min(100, (cfg.currentWeek + 1) / cfg.totalWeeks * 100)}% - 1px)`, title: 'Where the pace line sits today' })),
    h('div', { class: 'card-sub', style: 'margin:8px 0 0', text: `${pct1(me.goalProgressPct)} of the way to your group target. The marker is today's pace line.` }),
    h('div', { style: 'margin-top:16px' }, metricTiles(me))));

  /* --- my trajectory --- */
  /* --- log a weight on any day of any week --- */
  out.push(weightLogCard(me));

  out.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', { text: 'My trend' }),
      (me.daily || []).some((d) => !d.isWeighIn)
        ? h('span', { class: 'chip', text: 'faint dots are extra readings' })
        : null),
    me.series.length || (me.daily || []).length
      ? soloChart(me, cfg)
      : h('p', { class: 'muted', text: 'No weights yet. Your chart shows up as soon as you log one.' })));

  /* --- steps, any week --- */
  out.push(stepLogCard(me, 'My steps'));

  /* --- private goals --- */
  out.push(privateGoalsCard(me, priv));

  return h('div', null, out);
}

/* The person directly above you, and what it would take to pass them. Turns an
   abstract percentage into someone you can actually chase. */
function chaseLine(me, rank) {
  if (ST.group.memberCount < 2) return null;
  const ranked = ST.members.slice().sort((a, b) => b.totalLostPct - a.totalLostPct);
  const i = ranked.findIndex((m) => m.id === me.id);

  if (i === 0) {
    const next = ranked[1];
    const lead = me.totalLostPct - next.totalLostPct;
    return h('div', { class: 'chase' }, icon(ICON.trophy, 14),
      h('span', null, 'Top of the board — ',
        h('strong', { text: pct1(lead) }), ` clear of ${next.name}.`));
  }

  const target = ranked[i - 1];
  const gapPct = target.totalLostPct - me.totalLostPct;
  // What that gap is worth on your own scale, which is what you actually weigh.
  const kgNeeded = (gapPct / 100) * me.startKg;
  return h('div', { class: 'chase' }, icon(ICON.up, 14),
    h('span', null, h('strong', { text: wtu(kgNeeded) }), ` to pass ${target.name}.`));
}

function privateGoalsCard(me, priv) {
  const rows = [];

  if (priv.personalTargetKg) {
    rows.push(h('div', { style: 'margin-bottom:16px' },
      h('div', { style: 'display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px' },
        h('h3', { class: 'secondary', text: 'Personal weight target' }),
        h('span', { class: 'mono', style: 'font-weight:600', text: wtu(priv.personalTargetKg) })),
      h('div', { class: 'meter thin' },
        h('div', { class: `fill ${priv.personalProgressPct >= 100 ? 'done' : ''}`,
          style: `width:${Math.max(0.8, priv.personalProgressPct || 0)}%` })),
      h('div', { class: 'tile-note' },
        priv.personalRemaining <= 0.02
          ? 'Reached — nice.'
          : `${wtu(priv.personalRemaining)} to go${priv.personalPerWeek > 0 ? ` · ${wtu(priv.personalPerWeek)}/week` : ''}`)));
  }

  if (priv.personalStepGoal) {
    rows.push(h('div', null,
      h('div', { style: 'display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px' },
        h('h3', { class: 'secondary', text: 'Personal weekly step goal' }),
        h('span', { class: 'mono', style: 'font-weight:600', text: `${int(me.thisWeekSteps)} / ${int(priv.personalStepGoal)}` })),
      h('div', { class: 'meter thin' },
        h('div', { class: `fill ${priv.hitPersonalStepGoal ? 'done' : ''}`,
          style: `width:${Math.max(0.8, Math.min(100, priv.personalStepPct || 0))}%` })),
      h('div', { class: 'tile-note' },
        priv.hitPersonalStepGoal ? 'Hit for the week.' : `${int(Math.max(0, priv.personalStepGoal - me.thisWeekSteps))} steps to go`)));
  }

  if (!rows.length) {
    rows.push(h('p', { class: 'muted', text: 'Set your own targets alongside the group goal. Only you can see these.' }));
  }

  return h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: 'My private goals' }),
      h('span', { class: 'chip', text: 'Only visible to you' }),
      h('button', { class: 'icon-btn', text: rows.length && (priv.personalTargetKg || priv.personalStepGoal) ? 'Edit' : 'Set goals',
        onclick: () => openPersonalGoals() })),
    rows);
}

/* =========================================================================
   Tab: weight leaderboard
   ========================================================================= */

function tabWeight() {
  const cfg = ST.config;
  const g = ST.group;
  const ranked = ST.members.slice().sort((a, b) => b.totalLostPct - a.totalLostPct);
  const maxPct = Math.max(cfg.goalPct, ...ranked.map((m) => m.totalLostPct), 0.1);
  const out = [];

  /* group progress — the one hero figure on this view */
  out.push(h('div', { class: 'card' },
    h('div', { style: 'display:flex;align-items:flex-end;gap:20px;flex-wrap:wrap' },
      h('div', null,
        h('div', { class: 'hero' }, pct1(g.progressPctRaw)),
        // Percentage only: a group total plus your own number would give away
        // everyone else's by subtraction in a small group.
        h('div', { class: 'hero-label', text: g.progressPctRaw > 100
          ? `of the group goal — beaten by ${pct1(g.progressPctRaw - 100)}`
          : `of the group goal, everyone's ${cfg.goalPct}% combined` })),
      h('div', { style: 'flex:1' }),
      h('div', { style: 'text-align:right;font-size:13px' },
        h('div', { class: 'secondary' }, `${g.onTrackCount} of ${g.memberCount} on track`),
        h('div', { class: 'muted' }, `${cfg.goalPct}% each by ${dshort(cfg.targetDate)}`))),
    h('div', { class: 'meter tall', style: 'margin-top:16px' },
      h('div', { class: `fill ${g.progressPct >= 100 ? 'done' : ''}`, style: `width:${Math.max(1, g.progressPct)}%` }),
      h('div', { class: 'goalmark', style: `left:calc(${Math.min(100, (cfg.currentWeek + 1) / cfg.totalWeeks * 100)}% - 1px)`, title: 'Pace line today' })),
    g.pendingWeighIns.length
      ? h('div', null,
          h('p', { class: 'card-sub', style: 'margin:14px 0 0', text: `Still to weigh in for week ${cfg.currentWeek + 1}:` }),
          h('div', { class: 'chips' }, g.pendingWeighIns.map((n) => h('span', { class: 'chip' }, icon(ICON.clock, 11), n))))
      : h('p', { class: 'card-sub', style: 'margin:14px 0 0' }, `Everyone has logged week ${cfg.currentWeek + 1}.`)));

  /* the week just gone */
  const review = weekReviewCard();
  if (review) out.push(review);

  /* the leaderboard */
  out.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: 'Leaderboard' }),
      h('span', { class: 'chip', text: 'ranked by % of body weight lost' })),
    h('div', { class: 'rows' },
      ranked.map((m) => leaderRow(m, maxPct, cfg)))));

  /* trajectory chart + table view (the contrast relief) */
  out.push(chartCard(ranked, cfg));

  return h('div', null, out);
}

/* A few titles for the week just gone. Varied on purpose so it is not the same
   person every time. */
function weekReviewCard() {
  const a = ST.awards;
  if (!a || ST.group.memberCount < 2) return null;
  const by = (id) => ST.members.find((m) => m.id === id);

  const row = (label, award, fmt) => {
    if (!award) return null;
    const m = by(award.id);
    return h('div', { class: 'award' },
      h('span', { class: 'award-label', text: label }),
      m ? avatar(m, 'sm') : null,
      h('span', { class: 'award-name', text: award.name }),
      h('span', { class: 'award-val', text: fmt(award.value) }));
  };

  const rows = [
    row('Biggest drop', a.biggestDrop, (v) => pct1(v)),
    row('Most steps', a.mostSteps, (v) => int(v)),
    row('Most improved', a.mostImproved, (v) => `+${pct1(v)} on last week`),
  ].filter(Boolean);

  if (!rows.length) return null;

  return h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: `Week ${a.week + 1} in review` }),
      h('span', { class: 'chip', text: `${a.weighedCount} of ${a.memberCount} weighed in` })),
    rows,
    a.beatPace.length
      ? h('div', { class: 'chips', style: 'margin-top:12px' },
          h('span', { class: 'muted', style: 'font-size:12px;margin-right:2px' }, 'Beat their pace:'),
          a.beatPace.map((n) => h('span', { class: 'chip win' }, icon(ICON.check, 11), n)))
      : h('p', { class: 'card-sub', style: 'margin:12px 0 0' }, 'Nobody beat their pace line this week.'));
}

function leaderRow(m, maxPct, cfg) {
  const rank = ST.ranks.weight[m.id];
  const expanded = UI.expandedId === m.id;
  const width = Math.max(0, Math.min(100, (m.totalLostPct / maxPct) * 100));
  const paceX = Math.min(100, (cfg.goalPct * (cfg.currentWeek + 1) / cfg.totalWeeks / maxPct) * 100);
  const isMe = ST.me && m.id === ST.me.id;

  const move = m.rankMove || 0;
  const row = h('button', {
    class: 'rrow',
    'aria-expanded': expanded ? 'true' : 'false',
    onclick: () => { UI.expandedId = expanded ? null : m.id; render(); },
  },
    h('span', { class: `rank ${rank === 1 ? 'lead' : ''}` },
      String(rank),
      move !== 0
        ? h('span', { class: `move ${move > 0 ? 'up' : 'down'}`,
            title: `${move > 0 ? 'Up' : 'Down'} ${Math.abs(move)} since last week` },
            move > 0 ? '▲' : '▼', String(Math.abs(move)))
        : null),
    avatar(m),
    h('span', { class: 'who' },
      h('span', { class: 'nm' }, m.name, isMe ? h('span', { class: 'muted', text: ' · you' }) : null),
      h('span', { class: 'sub' },
        m.latestWeek === null ? 'no weigh-in yet'
          : weightsHidden(m) ? h('span', null, icon(ICON.lock, 10), ' weight private')
          : `${wtu(m.currentKg)} now`)),
    h('span', { class: 'bar-cell' },
      h('span', { class: 'meter', style: 'display:block' },
        h('span', { class: `fill ${m.totalLostPct <= 0 ? 'zero' : m.goalProgressPct >= 100 ? 'done' : ''}`,
          style: `display:block;position:absolute;top:0;bottom:0;left:0;width:${Math.max(0.8, width)}%` }),
        h('span', { class: 'goalmark', style: `left:calc(${paceX}% - 1px)`, title: 'Pace line today' }))),
    h('span', { class: 'val' }, pct1(m.totalLostPct),
      weightsHidden(m) ? null : h('small', null, ` · ${wt(m.totalLost)} ${unit()}`)));

  if (!expanded) return row;

  return h('div', null, row,
    h('div', { class: 'detail' },
      metricTiles(m),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;font-size:12px' },
        weightsHidden(m)
          ? h('span', { class: 'chip' }, icon(ICON.lock, 11), 'Weights private')
          : h('span', { class: 'chip' }, `Started ${wtu(m.startKg)}`),
        h('span', { class: 'chip' }, weightsHidden(m)
          ? `Averaging ${pct1(asPct(m, m.avgPerWeek))}/week`
          : `Averaging ${wtu(m.avgPerWeek)}/week`),
        h('span', { class: 'chip' }, m.latestWeek === null ? 'No trend yet'
          : m.projectedHitsTarget ? `On this pace: hits target`
          : weightsHidden(m) ? 'On this pace: falls short'
          : `On this pace: ends at ${wtu(m.projected)}`),
        h('span', { class: 'chip' }, icon(ICON.shoe, 11), `${int(m.thisWeekSteps)} steps this week`))));
}

/* =========================================================================
   Tab: step race
   ========================================================================= */

function tabSteps() {
  const cfg = ST.config;
  const scope = UI.raceScope;
  const key = scope === 'week' ? 'thisWeekSteps' : 'totalSteps';
  const ranked = ST.members.slice().sort((a, b) => b[key] - a[key]);
  const leader = ranked[0];
  const me = ST.me;
  const target = scope === 'week' ? periodStepTarget(cfg.currentWeek) : cumulativeStepTarget(cfg.currentWeek);
  const max = Math.max(target, ...ranked.map((m) => m[key]), 1);
  const out = [];

  out.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: 'The race' }),
      h('div', { class: 'seg' },
        h('button', { 'aria-pressed': scope === 'week' ? 'true' : 'false', text: 'This week',
          onclick: () => { UI.raceScope = 'week'; render(); } }),
        h('button', { 'aria-pressed': scope === 'total' ? 'true' : 'false', text: 'Whole challenge',
          onclick: () => { UI.raceScope = 'total'; render(); } }))),
    h('div', { style: 'display:flex;align-items:flex-end;gap:20px;flex-wrap:wrap;margin-bottom:20px' },
      h('div', null,
        h('div', { class: 'hero' }, compact(leader ? leader[key] : 0)),
        h('div', { class: 'hero-label' },
          leader ? `${leader.name} leads ${scope === 'week' ? `week ${cfg.currentWeek + 1}` : 'the challenge'}` : 'nobody has logged steps yet')),
      h('div', { style: 'flex:1' }),
      h('div', { style: 'text-align:right;font-size:13px' },
        h('div', { class: 'secondary' }, `${int(scope === 'week' ? ST.group.totalStepsThisWeek : ST.group.totalStepsAll)} steps as a group`),
        h('div', { class: 'muted' }, `target ${int(target)} each`))),
    h('div', { class: 'rows' }, ranked.map((m) => raceRow(m, key, max, target, scope))),
    h('p', { class: 'card-sub', style: 'margin:16px 0 0' },
      `The dark marker is the ${scope === 'week' ? 'weekly' : 'cumulative'} target of ${int(target)} steps. ` +
      (max > target ? 'Bars are scaled to the leader, who is already past it.' : 'Bars are scaled to that target.'))));

  if (me) out.push(stepLogCard(me, 'Log my steps'));

  out.push(stepWeeksCard());
  return h('div', null, out);
}

function raceRow(m, key, max, target, scope) {
  const rank = ST.ranks[scope === 'week' ? 'stepsWeek' : 'stepsTotal'][m.id];
  const val = m[key];
  const width = Math.max(0.8, (val / max) * 100);
  const markX = Math.min(100, (target / max) * 100);
  const hit = val >= target;
  const isMe = ST.me && m.id === ST.me.id;

  return h('div', { class: 'rrow' },
    h('span', { class: `rank ${rank === 1 ? 'lead' : ''}`, text: String(rank) }),
    avatar(m),
    h('span', { class: 'who' },
      h('span', { class: 'nm' }, m.name, isMe ? h('span', { class: 'muted', text: ' · you' }) : null),
      h('span', { class: 'sub' },
        hit ? h('span', { style: 'color:var(--good-text)' }, 'target hit')
            : `${int(Math.max(0, target - val))} to target`)),
    h('span', { class: 'bar-cell' },
      h('span', { class: 'meter', style: 'display:block' },
        h('span', { class: `fill ${hit ? 'done' : ''} ${val === 0 ? 'zero' : ''}`,
          style: `display:block;position:absolute;top:0;bottom:0;left:0;width:${width}%` }),
        h('span', { class: 'goalmark', style: `left:calc(${markX}% - 1px)`, title: `Target ${int(target)}` }))),
    h('span', { class: 'val' }, int(val),
      hit ? h('small', null, ' ✓') : null));
}

function stepWeeksCard() {
  const cfg = ST.config;
  const weeks = cfg.currentWeek + 1;
  if (weeks < 2) return null;
  const members = ST.members;
  const max = Math.max(cfg.weeklyStepTarget, ...members.flatMap((m) => m.stepWeeks.slice(0, weeks)), 1);

  return h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', { text: 'Steps by week' })),
    h('div', { class: 'tablewrap' },
      h('table', { class: 'data' },
        h('thead', null, h('tr', null,
          h('th', { text: 'Member' }),
          Array.from({ length: weeks }, (_, w) => h('th', { text: `W${w + 1}` })),
          h('th', { text: 'Total' }))),
        h('tbody', null,
          members.slice().sort((a, b) => b.totalSteps - a.totalSteps).map((m) =>
            h('tr', null,
              h('td', null, h('div', { class: 'name' }, avatar(m, 'sm'), m.name)),
              Array.from({ length: weeks }, (_, w) => {
                const v = m.stepWeeks[w] || 0;
                const strength = v / max;
                return h('td', {
                  style: v ? `background:color-mix(in srgb, var(--seq-fill) ${Math.round(strength * 55)}%, transparent)` : '',
                  title: v >= periodStepTarget(w) ? 'Target hit' : '',
                }, v ? compact(v) : h('span', { class: 'muted', text: '–' }));
              }),
              h('td', { style: 'font-weight:600' }, int(m.totalSteps))))))));
}

/* The seven days of one week, built from the viewer's own step history so any past
   week can be filled in — not just the current one. */
function weekDaysOf(weekIndex) {
  const cfg = ST.config;
  const d0 = parseISO(cfg.weeks[weekIndex].start);
  return Array.from({ length: cfg.weeks[weekIndex].days }, (_, i) => {
    // Step in calendar days, not epoch milliseconds — going through ms shifts the
    // whole grid by a day in any timezone ahead of UTC.
    const dt = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i);
    const p = (v) => String(v).padStart(2, '0');
    const day = `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
    return { day, count: (ST.myStepDays || {})[day] || 0, future: day > cfg.today };
  });
}

function dayGrid(days, editable) {
  const cfg = ST.config;
  const max = Math.max(...days.map((d) => d.count), ST.config.weeklyStepTarget / 7, 1);
  return h('div', { class: 'daygrid' },
    days.map((d) => {
      const kids = [
        h('div', { class: 'dow', text: dow(d.day) }),
        h('div', { class: `num ${d.count ? '' : 'empty'}`, text: d.count ? compact(d.count) : '–' }),
        h('div', { class: 'spark' },
          h('i', { class: d.count ? '' : 'none', style: `height:${d.count ? Math.max(8, (d.count / max) * 26) : 2}px` })),
      ];
      const cls = `day ${d.day === cfg.today ? 'today' : ''} ${d.future ? 'future' : ''}`;
      if (!editable || d.future) return h('div', { class: cls, title: d.day }, kids);
      return h('button', { class: cls, title: `${d.day} — tap to log`, onclick: () => openSteps(d.day, d.count) }, kids);
    }));
}

/* ‹ Week 3 · Aug 4–Aug 10 › — bounded by the challenge, never into the future. */
function weekNav(w, set, label) {
  const cfg = ST.config;
  const jump = (delta) => { set(M_clamp(w + delta, 0, cfg.currentWeek)); render(); };
  return h('div', { style: 'display:flex;align-items:center;gap:6px' },
    h('button', { class: 'icon-btn', 'aria-label': 'Previous week', disabled: w <= 0,
      onclick: () => jump(-1) }, icon(ICON.chev, 14, 180)),
    h('span', { class: 'chip', style: 'min-width:170px;justify-content:center',
      text: label || `Week ${w + 1} · ${dshort(cfg.weeks[w].start)}–${dshort(cfg.weeks[w].weighInDay)}` }),
    h('button', { class: 'icon-btn', 'aria-label': 'Next week', disabled: w >= cfg.currentWeek,
      onclick: () => jump(1) }, icon(ICON.chev, 14)));
}

/* A period's step target scales with how long the period actually is, so a short
   final stretch is not an impossible week. */
/* Weigh-ins are not evenly spaced once the challenge ends mid-week, so the chart
   has to position them by their real day-offset. */
const weighInOffset = (w) => daysBetween(ST.config.startDate, ST.config.weeks[w].weighInDay);

const periodStepTarget = (w) =>
  Math.round(ST.config.weeklyStepTarget * (ST.config.weeks[w].days / 7));
const cumulativeStepTarget = (upto) => {
  let n = 0;
  for (let w = 0; w <= upto; w++) n += periodStepTarget(w);
  return n;
};

const weightWeek = () => M_clamp(UI.weightWeek ?? ST.config.currentWeek, 0, ST.config.currentWeek);

/* The seven days of a week with whatever weight was recorded on each. The day that
   opens the week is that week's official weigh-in — the only one that counts. */
const weightByDay = () => new Map((ST.me?.daily || []).map((d) => [d.day, d.kg]));

const isoPlus = (iso, n) => {
  const d = parseISO(iso);
  const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const p = (v) => String(v).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
};

/* A week is bounded by two readings: where you were when it began and where you
   were when it ended. Those are the numbers that matter, so they lead. */
function weightAnchors(weekIndex) {
  const cfg = ST.config;
  const byDay = weightByDay();
  const openDay = weekIndex === 0 ? cfg.startDate : cfg.weeks[weekIndex - 1].weighInDay;
  const closeDay = cfg.weeks[weekIndex].weighInDay;
  return {
    open: {
      day: openDay,
      kg: weekIndex === 0 ? ST.me.startKg : (byDay.has(openDay) ? byDay.get(openDay) : null),
      isStart: weekIndex === 0,
      week: weekIndex - 1,
      future: openDay > cfg.today,
    },
    close: {
      day: closeDay,
      kg: byDay.has(closeDay) ? byDay.get(closeDay) : null,
      isStart: false,
      week: weekIndex,
      future: closeDay > cfg.today,
    },
  };
}

/* The days between the two anchors — extra readings, not counted by anything. */
function weightMidDays(weekIndex) {
  const cfg = ST.config;
  const byDay = weightByDay();
  const openDay = weekIndex === 0 ? cfg.startDate : cfg.weeks[weekIndex - 1].weighInDay;
  return Array.from({ length: Math.max(0, cfg.weeks[weekIndex].days - 1) }, (_, i) => {
    const day = isoPlus(openDay, i + 1);
    return { day, future: day > cfg.today, kg: byDay.has(day) ? byDay.get(day) : null };
  });
}

/* Weight logging for one week: seven days, with the weigh-in day set apart. */
function weightLogCard(me) {
  const cfg = ST.config;
  const w = weightWeek();
  const { open, close } = weightAnchors(w);
  const mid = weightMidDays(w);
  const isCurrent = w === cfg.currentWeek;
  const change = open.kg !== null && close.kg !== null ? open.kg - close.kg : null;

  const anchor = (a, role) => {
    const kids = [
      h('div', { class: 'anchor-role', text: role }),
      h('div', { class: 'anchor-when', text: `${dow(a.day)} ${dshort(a.day)}` }),
      a.kg === null
        ? h('div', { class: 'anchor-val empty', text: a.future ? 'not yet' : 'tap to add' })
        : h('div', { class: 'anchor-val' }, wt(a.kg), h('small', { text: ' ' + unit() })),
    ];
    const cls = `anchor ${a.kg !== null ? 'filled' : ''} ${a.future ? 'future' : ''}`;
    if (a.future) return h('div', { class: cls }, kids);
    return h('button', {
      class: cls,
      title: `${a.day} — tap to ${a.kg === null ? 'add' : 'edit'}`,
      onclick: () => (a.isStart
        ? openStartWeight()
        : openWeightDay(a.day, a.kg, true, a.week)),
    }, kids);
  };

  return h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: 'My weight' }),
      close.kg !== null
        ? h('span', { class: 'pill good' }, icon(ICON.check, 12), `week ${w + 1} weighed in`)
        : h('span', { class: 'pill' + (close.future ? ' waiting' : ' behind') },
            icon(close.future ? ICON.clock : ICON.alert, 12),
            close.future ? `weigh-in ${dshort(close.day)}` : 'weigh-in missing')),

    h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap' },
      weekNav(w, (v) => { UI.weightWeek = v; },
        `Week ${w + 1} · ${dshort(open.day)} → ${dshort(close.day)}`),
      !isCurrent
        ? h('button', { class: 'icon-btn', text: 'Back to this week',
            onclick: () => { UI.weightWeek = cfg.currentWeek; render(); } })
        : null),

    /* the two readings that define the week */
    h('div', { class: 'anchors' },
      anchor(open, w === 0 ? 'Starting weight' : `End of week ${w}`),
      h('div', { class: 'anchor-gap' },
        change === null
          ? h('span', { class: 'muted', text: '→' })
          : h('span', { class: `anchor-change ${change > 0.02 ? 'down' : change < -0.02 ? 'up' : ''}`,
              text: delta(change) })),
      anchor(close, `Weigh-in ${w + 1}`)),

    /* everything in between is optional colour */
    h('div', { class: 'card-sub', style: 'margin:16px 0 8px' },
      'In between — optional. These show on your chart but never change the leaderboard.'),
    h('div', { class: 'daygrid six' },
      mid.map((d) => {
        const kids = [
          h('div', { class: 'dow', text: dow(d.day) }),
          h('div', { class: `num ${d.kg === null ? 'empty' : ''}`, text: d.kg === null ? '–' : wt(d.kg) }),
          h('div', { class: 'wi-tag ghost', text: dshort(d.day).split(' ')[1] }),
        ];
        const cls = `day ${d.day === cfg.today ? 'today' : ''} ${d.future ? 'future' : ''}`;
        if (d.future) return h('div', { class: cls, title: d.day }, kids);
        return h('button', { class: cls, title: `${d.day} — tap to log`,
          onclick: () => openWeightDay(d.day, d.kg, false, w) }, kids);
      })));
}

const M_clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const stepWeek = () => M_clamp(UI.stepWeek ?? ST.config.currentWeek, 0, ST.config.currentWeek);

/* Step logging for whichever week is selected, with its own total against the target. */
function stepLogCard(me, title) {
  const cfg = ST.config;
  const w = stepWeek();
  const days = weekDaysOf(w);
  const total = days.reduce((a, d) => a + d.count, 0);
  const target = periodStepTarget(w);
  const hit = total >= target;
  const isCurrent = w === cfg.currentWeek;
  const priv = me.private || {};

  return h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: title }),
      h('span', { class: 'pill' + (hit ? ' good' : '') },
        hit ? icon(ICON.check, 12) : icon(ICON.shoe, 12),
        `${int(total)} / ${int(target)}`)),
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap' },
      weekNav(w, (v) => { UI.stepWeek = v; }),
      !isCurrent
        ? h('button', { class: 'icon-btn', text: 'Back to this week',
            onclick: () => { UI.stepWeek = cfg.currentWeek; render(); } })
        : null),
    h('div', { class: 'meter', style: 'margin-bottom:14px' },
      h('div', { class: `fill ${hit ? 'done' : ''} ${total === 0 ? 'zero' : ''}`,
        style: `width:${Math.max(0.8, Math.min(100, target > 0 ? (total / target) * 100 : 0))}%` })),
    dayGrid(days, true),
    h('p', { class: 'card-sub', style: 'margin:12px 0 0' },
      isCurrent
        ? `Tap a day to log it. Use the arrows to fill in earlier weeks.${priv.personalStepGoal ? '' : ''}`
        : 'Filling in an earlier week. Everything recalculates as soon as you save.'));
}

/* =========================================================================
   Charts
   ========================================================================= */

function niceTicks(min, max, count = 5) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw) || mag * 10;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 1000; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return { ticks: out, lo, hi };
}

/* One person's own trajectory: their weigh-ins against their pace line. */
function soloChart(m, cfg) {
  return lineChart([m], cfg, { showPace: true, height: 240, forceMode: 'weight', legend: false });
}

function chartCard(ranked, cfg) {
  const many = ranked.length > MAX_OVERLAY_SERIES;
  const head = h('div', { class: 'card-head' },
    h('h2', { text: 'Progress over time' }),
    h('div', { class: 'seg' },
      h('button', { 'aria-pressed': UI.chartMode === 'pct' ? 'true' : 'false', text: '% lost',
        onclick: () => { UI.chartMode = 'pct'; render(); } }),
      h('button', { 'aria-pressed': UI.chartMode === 'weight' ? 'true' : 'false', text: 'Weight',
        onclick: () => { UI.chartMode = 'weight'; render(); } })),
    h('button', { class: 'icon-btn', text: UI.chartTable ? 'Chart' : 'Table',
      onclick: () => { UI.chartTable = !UI.chartTable; render(); } }));

  const body = UI.chartTable
    ? dataTable(ranked, cfg)
    : many
      ? smallMultiples(ranked, cfg)
      : lineChart(ranked, cfg, { showPace: UI.chartMode === 'pct', height: 320, legend: true });

  return h('div', { class: 'card' }, head,
    h('p', { class: 'card-sub' },
      UI.chartMode === 'pct'
        ? 'Percent of starting body weight lost, so everyone compares fairly. The grey line is the pace needed to hit the group goal.'
        : `Weight in ${unit()}. Each line is one person${many ? ', one panel each' : ''}.`),
    body);
}

/* The table view — also the accessibility relief for light-mode palette contrast. */
function dataTable(ranked, cfg) {
  const weeks = cfg.currentWeek + 1;
  const fmt = (m, w) => {
    const pt = m.series.find((p) => p.week === w);
    if (!pt) return h('span', { class: 'muted', text: '–' });
    if (UI.chartMode === 'pct') return pct1(((m.startKg - pt.kg) / m.startKg) * 100);
    // The table is a weight view, so a private member's cells stay closed.
    return weightsHidden(m) ? h('span', { class: 'muted', title: 'Weights private' }, '••') : wt(pt.kg);
  };
  return h('div', { class: 'tablewrap' },
    h('table', { class: 'data' },
      h('thead', null, h('tr', null,
        h('th', { text: 'Member' }),
        h('th', { text: 'Start' }),
        Array.from({ length: weeks }, (_, w) => h('th', { text: `W${w + 1}` })),
        h('th', { text: 'Total lost' }),
        h('th', { text: 'On track' }))),
      h('tbody', null, ranked.map((m) =>
        h('tr', null,
          h('td', null, h('div', { class: 'name' }, avatar(m, 'sm'), m.name)),
          h('td', { class: 'muted' }, UI.chartMode === 'pct' ? '0.0%' : weightsHidden(m) ? '••' : wt(m.startKg)),
          Array.from({ length: weeks }, (_, w) => h('td', null, fmt(m, w))),
          h('td', { style: 'font-weight:600' }, UI.chartMode === 'pct' ? pct1(m.totalLostPct) : weightsHidden(m) ? '••' : wt(m.totalLost)),
          h('td', null, m.onTrack === null ? h('span', { class: 'muted', text: '–' })
            : m.onTrack ? h('span', { style: 'color:var(--good-text)', text: 'yes' })
            : h('span', { style: 'color:var(--critical)', text: 'no' })))))));
}

/* The chart's drawing width: the card's inner width, capped at the desktop size. */
const chartWidth = () => Math.max(280, Math.min(760, Math.round(innerWidth - 82)));

// Charts are drawn to the viewport width, so redraw when it changes a lot
// (rotation, resizing a desktop window) — but never under someone typing.
let drawnWidth = chartWidth();
addEventListener('resize', () => {
  clearTimeout(addEventListener.t);
  addEventListener.t = setTimeout(() => {
    if (Math.abs(chartWidth() - drawnWidth) < 40) return;
    if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    drawnWidth = chartWidth();
    if (ST.config) render();
  }, 200);
});

/* Overlaid multi-series line chart with crosshair + tooltip. */
function lineChart(members, cfg, opts = {}) {
  const { showPace = true, height = 320, legend: wantLegend = true, forceMode } = opts;
  const mode = forceMode || UI.chartMode;
  // Draw at the width it will actually occupy: a fixed 760-wide viewBox shrunk
  // onto a phone turns 11px labels into 5px ones.
  const W = chartWidth();
  const H = W < 560 ? Math.round(height * 0.85) : height;
  const PAD = { t: 16, r: members.length <= LABEL_LIMIT ? 88 : 20, b: 30, l: 46 };
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const lastWeek = cfg.totalWeeks - 1;

  /* Someone who has not weighed in has no trend to draw. Left in, they became a
     lone dot at their starting weight with a leader line stretching out to their
     name — which reads exactly like a flat trend line, and is not one. */
  const plottable = members.filter((m) => m.series.length > 0);
  const notLogged = members.length - plottable.length;

  // In the weight view, members keeping their weights private are left out — a line
  // sitting at a readable y-value on a shared axis is not private. They appear
  // normally in the percentage view, which gives nothing away.
  const shown = plottable.filter((m) => !UI.hidden.has(m.id) && !(mode === 'weight' && weightsHidden(m)));
  const omittedForPrivacy = mode === 'weight' ? plottable.filter(weightsHidden).length : 0;
  const valOf = (m, kg) => (mode === 'pct' ? ((m.startKg - kg) / m.startKg) * 100 : fromKg(kg));

  /* domain */
  const vals = [];
  for (const m of shown) {
    vals.push(valOf(m, m.startKg));
    for (const p of m.series) vals.push(valOf(m, p.kg));
    // Extra readings must fit inside the axis too, or they render off-chart.
    for (const d of m.daily || []) vals.push(valOf(m, d.kg));
    if (mode === 'weight') vals.push(fromKg(m.targetKg));
  }
  if (mode === 'pct') { vals.push(0); if (showPace) vals.push(cfg.goalPct); }
  if (!vals.length) vals.push(0, 1);

  const { ticks, lo, hi } = niceTicks(Math.min(...vals), Math.max(...vals), 5);
  // The x-axis runs in days, not weeks, so extra readings can sit between
  // weigh-ins. Offset 0 is week 1 — which IS the starting weight, so there is no
  // separate baseline point to draw.
  const lastOffset = Math.max(1, cfg.totalDays);
  const xd = (offset) => PAD.l + (offset / lastOffset) * iw;
  const x = (w) => xd(weighInOffset(w));
  const y = (v) => PAD.t + ih - ((v - lo) / (hi - lo || 1)) * ih;

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `Progress by week for ${shown.length} member(s)` });

  /* gridlines — hairline, solid, recessive */
  for (const t of ticks) {
    svg.append(s('line', { x1: PAD.l, x2: W - PAD.r, y1: y(t), y2: y(t),
      stroke: 'var(--grid)', 'stroke-width': 1 }));
    svg.append(s('text', { x: PAD.l - 9, y: y(t) + 4, 'text-anchor': 'end',
      fill: 'var(--text-muted)', 'font-size': 11, 'font-variant-numeric': 'tabular-nums',
      text: mode === 'pct' ? `${t}%` : String(t) }));
  }
  /* baseline */
  svg.append(s('line', { x1: PAD.l, x2: W - PAD.r, y1: y(lo), y2: y(lo),
    stroke: 'var(--axis)', 'stroke-width': 1 }));

  /* x labels: the start date, then weigh-in numbers, thinned so they never collide */
  // As many week numbers as fit at ~28px apart, never crowding "Start" or the
  // final week's label.
  const every = Math.max(1, Math.ceil((lastWeek + 1) / Math.max(2, Math.floor(iw / 28))));
  svg.append(s('text', { x: xd(0), y: H - 9, 'text-anchor': 'middle',
    fill: 'var(--text-muted)', 'font-size': 11, text: 'Start' }));
  for (let w = 0; w <= lastWeek; w++) {
    if (w % every !== 0 && w !== lastWeek) continue;
    if (x(w) - xd(0) < 30) continue;
    if (w !== lastWeek && x(lastWeek) - x(w) < 22) continue;
    svg.append(s('text', { x: x(w), y: H - 9, 'text-anchor': 'middle',
      fill: 'var(--text-muted)', 'font-size': 11, text: String(w + 1) }));
  }

  /* pace line — neutral grey, kept out of the categorical palette */
  if (showPace && mode === 'pct') {
    svg.append(s('line', {
      x1: xd(0), y1: y(0), x2: x(lastWeek), y2: y(cfg.goalPct),
      stroke: 'var(--text-muted)', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.7,
    }));
    svg.append(s('text', { x: x(lastWeek) - 4, y: y(cfg.goalPct) - 9, 'text-anchor': 'end',
      fill: 'var(--text-muted)', 'font-size': 11, 'font-weight': 500, text: `pace · ${cfg.goalPct}%` }));
  }
  if (showPace && mode === 'weight' && shown.length === 1) {
    const m = shown[0];
    svg.append(s('line', {
      x1: xd(0), y1: y(fromKg(m.startKg)), x2: x(lastWeek), y2: y(fromKg(m.targetKg)),
      stroke: 'var(--text-muted)', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.7,
    }));
    svg.append(s('text', { x: x(lastWeek) - 4, y: y(fromKg(m.targetKg)) + 16, 'text-anchor': 'end',
      fill: 'var(--text-muted)', 'font-size': 11, 'font-weight': 500, text: 'target pace' }));
  }

  /* Extra readings first, so the official line always draws on top of them. They
     are deliberately quiet: small, translucent, unconnected — context, not data
     anyone is ranked on. */
  for (const m of shown) {
    const extras = (m.daily || []).filter((d) => !d.isWeighIn);
    if (!extras.length) continue;
    const color = seriesVar(m.colorSlot);
    if (shown.length === 1) {
      // On a single-person chart a faint thread through every reading shows the
      // week's wobble without competing with the weigh-in line.
      const all = (m.daily || []).map((d) => [d.offset, valOf(m, d.kg)]);
      svg.append(s('polyline', {
        points: all.map(([o, v]) => `${xd(o)},${y(v)}`).join(' '),
        fill: 'none', stroke: color, 'stroke-width': 1.5, opacity: 0.28,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      }));
    }
    for (const d of extras) {
      svg.append(s('circle', {
        cx: xd(d.offset), cy: y(valOf(m, d.kg)), r: 2.6,
        fill: color, opacity: 0.45,
      }));
    }
  }

  /* Official weigh-ins: the line everything is measured on. */
  const directLabels = shown.length <= LABEL_LIMIT;
  const endLabels = [];
  for (const m of shown) {
    const pts = [[0, valOf(m, m.startKg)], ...m.series.map((p) => [weighInOffset(p.week), valOf(m, p.kg)])];
    const color = seriesVar(m.colorSlot);
    if (pts.length > 1) {
      svg.append(s('polyline', {
        points: pts.map(([o, v]) => `${xd(o)},${y(v)}`).join(' '),
        fill: 'none', stroke: color, 'stroke-width': 2.5,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      }));
    }
    /* every weigh-in gets a ringed dot, so the official points read as anchors */
    for (const [o, v] of pts.slice(1)) {
      svg.append(s('circle', { cx: xd(o), cy: y(v), r: 3.6, fill: color,
        stroke: 'var(--surface-1)', 'stroke-width': 1.5 }));
    }
    const [lo2, lv] = pts[pts.length - 1];
    svg.append(s('circle', { cx: xd(lo2), cy: y(lv), r: 4.8, fill: color,
      stroke: 'var(--surface-1)', 'stroke-width': 2 }));
    // Placed after every line is drawn, so collisions can be resolved together.
    if (directLabels) {
      endLabels.push({ m, color, x: xd(lo2), y: y(lv), anchorY0: y(lv), name: m.name.split(/\s+/)[0] });
    }
  }

  /* Names at the right edge. Where lines converge the labels would sit on top of
     each other, so nudge them apart and run a thin leader back to the line — a
     shifted label with no connector just detaches from its data. */
  if (endLabels.length) {
    const LINE_H = 14;
    endLabels.sort((a, b) => a.y - b.y);
    // spread downward from each collision, then lift the stack if it overruns
    for (let i = 1; i < endLabels.length; i++) {
      const gap = endLabels[i].y - endLabels[i - 1].y;
      if (gap < LINE_H) endLabels[i].y = endLabels[i - 1].y + LINE_H;
    }
    const overflow = endLabels[endLabels.length - 1].y - (PAD.t + ih);
    if (overflow > 0) for (const l of endLabels) l.y -= overflow;
    for (const l of endLabels) l.y = Math.max(PAD.t + 4, l.y);

    const labelX = Math.max(...endLabels.map((l) => l.x)) + 12;
    for (const l of endLabels) {
      // only draw a connector when the label actually moved off its point
      if (Math.abs(l.y - l.anchorY0) > 1 || l.x < labelX - 13) {
        svg.append(s('polyline', {
          points: `${l.x + 6},${l.anchorY0} ${labelX - 5},${l.y - 3.5}`,
          fill: 'none', stroke: l.color, 'stroke-width': 1, opacity: 0.5,
        }));
      }
      svg.append(s('text', { x: labelX, y: l.y, fill: 'var(--text-secondary)',
        'font-size': 11.5, 'font-weight': 550, text: l.name }));
    }
  }

  /* crosshair + tooltip */
  const box = h('div', { class: 'chartbox' }, svg);
  const tip = h('div', { class: 'tip' });
  box.append(tip);
  const cross = s('line', { y1: PAD.t, y2: PAD.t + ih, stroke: 'var(--axis)', 'stroke-width': 1, opacity: 0 });
  svg.append(cross);
  const dots = s('g', null);
  svg.append(dots);

  const hit = s('rect', { x: PAD.l - 8, y: PAD.t, width: iw + 16, height: ih, fill: 'transparent', style: 'cursor:crosshair' });
  svg.append(hit);

  const hide = () => { cross.setAttribute('opacity', 0); dots.replaceChildren(); tip.classList.remove('on'); };
  // Snap to the nearest actual point — the start, or a weigh-in — because the
  // weigh-ins are not evenly spaced once the challenge ends mid-week.
  const stops = [{ w: -1, off: 0 }, ...cfg.weeks.map((_, i) => ({ w: i, off: weighInOffset(i) }))];
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const off = ((px - PAD.l) / iw) * lastOffset;
    let best = stops[0];
    for (const st of stops) if (Math.abs(st.off - off) < Math.abs(best.off - off)) best = st;
    const w = best.w;
    const cx = xd(best.off);

    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('opacity', 1);

    const rows = [];
    dots.replaceChildren();
    for (const m of shown) {
      const kg = w === -1 ? m.startKg : (m.series.find((p) => p.week === w) || {}).kg;
      if (kg === undefined) continue;
      const v = valOf(m, kg);
      dots.append(s('circle', { cx, cy: y(v), r: 4.5, fill: seriesVar(m.colorSlot),
        stroke: 'var(--surface-1)', 'stroke-width': 2 }));
      rows.push([m, mode === 'pct' ? pct1(v) : `${n1(v)} ${unit()}`, v]);
    }
    rows.sort((a, b) => b[2] - a[2]);
    tip.replaceChildren();
    add(tip, [
      h('div', { class: 'th', text: w === -1
        ? `Start · ${dshort(cfg.startDate)}`
        : `Weigh-in ${w + 1} · ${dow(cfg.weeks[w].weighInDay)} ${dshort(cfg.weeks[w].weighInDay)}` }),
      rows.length
        ? rows.map(([m, txt]) =>
            h('div', { class: 'tr' },
              h('span', { class: 'k', style: `background:${seriesVar(m.colorSlot)}` }),
              h('span', { class: 'n', text: m.name }),
              h('span', { class: 'v', text: txt })))
        : h('div', { class: 'tr' }, h('span', { class: 'n', text: 'No weigh-ins' })),
    ]);
    tip.classList.add('on');

    const leftPx = (cx / W) * r.width;
    const flip = leftPx > r.width - 165;
    tip.style.left = `${flip ? leftPx - 12 : leftPx + 12}px`;
    tip.style.transform = flip ? 'translateX(-100%)' : 'none';
    tip.style.top = `${Math.max(0, ((ev.clientY - r.top) / r.height) * r.height - 20)}px`;
  };

  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', hide);

  /* Say plainly when someone has been left out, rather than letting the chart
     quietly disagree with the leaderboard. */
  const reasons = [];
  if (notLogged) {
    reasons.push(notLogged === 1
      ? '1 member has not weighed in yet'
      : `${notLogged} members have not weighed in yet`);
  }
  if (omittedForPrivacy) {
    reasons.push(omittedForPrivacy === 1
      ? '1 keeps their weights private, so is only on the % lost view'
      : `${omittedForPrivacy} keep their weights private, so are only on the % lost view`);
  }
  const privacyNote = reasons.length
    ? h('p', { class: 'card-sub', style: 'margin:10px 0 0' },
        `Not shown: ${reasons.join('; ')}.`)
    : null;

  if (!wantLegend || plottable.length < 2) {
    return privacyNote ? h('div', null, box, privacyNote) : box;
  }

  const leg = h('div', { class: 'legend' },
    // Only members actually on the chart — a legend key for someone with no line
    // toggles nothing and just implies data that is not there.
    plottable.map((m) => {
      const off = UI.hidden.has(m.id);
      return h('button', {
        class: `legend-btn item ${off ? 'off' : ''}`,
        title: off ? 'Show' : 'Hide',
        onclick: () => { off ? UI.hidden.delete(m.id) : UI.hidden.add(m.id); render(); },
      },
        h('span', { class: 'key', style: `background:${seriesVar(m.colorSlot)}` }),
        h('span', { text: m.name }));
    }),
    showPace && mode === 'pct'
      ? h('span', { class: 'item' }, h('span', { class: 'key', style: 'background:var(--text-muted)' }), 'target pace')
      : null);

  return h('div', null, box, leg, privacyNote);
}

/* Nine or more members: one panel each instead of a nine-colour overlay. */
function smallMultiples(ranked, cfg) {
  const mode = UI.chartMode;
  const valOf = (m, kg) => (mode === 'pct' ? ((m.startKg - kg) / m.startKg) * 100 : fromKg(kg));
  const allVals = ranked.flatMap((m) => [
    valOf(m, m.startKg),
    ...m.series.map((p) => valOf(m, p.kg)),
    ...(m.daily || []).map((d) => valOf(m, d.kg)),
  ]);
  if (mode === 'pct') allVals.push(0, cfg.goalPct);
  const lo = Math.min(...allVals, 0);
  const hi = Math.max(...allVals, 1);
  const lastWeek = cfg.totalWeeks - 1;

  const panel = (m) => {
    const W = 240, H = 86, P = { t: 8, r: 8, b: 8, l: 8 };
    const lastOffset = Math.max(1, cfg.totalDays);
    const xd = (o) => P.l + (o / lastOffset) * (W - P.l - P.r);
    const x = (w) => xd(weighInOffset(w));
    const y = (v) => P.t + (H - P.t - P.b) - ((v - lo) / (hi - lo || 1)) * (H - P.t - P.b);
    const pts = [[0, valOf(m, m.startKg)], ...m.series.map((p) => [weighInOffset(p.week), valOf(m, p.kg)])];
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
    svg.append(s('line', { x1: P.l, x2: W - P.r, y1: y(lo), y2: y(lo), stroke: 'var(--grid)', 'stroke-width': 1 }));
    if (mode === 'pct') {
      svg.append(s('line', { x1: xd(0), y1: y(0), x2: x(lastWeek), y2: y(cfg.goalPct),
        stroke: 'var(--text-muted)', 'stroke-width': 1.5, opacity: 0.55 }));
    }
    for (const d of (m.daily || []).filter((r) => !r.isWeighIn)) {
      svg.append(s('circle', { cx: xd(d.offset), cy: y(valOf(m, d.kg)), r: 1.8,
        fill: seriesVar(m.colorSlot), opacity: 0.45 }));
    }
    if (pts.length > 1) {
      svg.append(s('polyline', { points: pts.map(([o, v]) => `${xd(o)},${y(v)}`).join(' '),
        fill: 'none', stroke: seriesVar(m.colorSlot), 'stroke-width': 2,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    }
    if (m.series.length) {
      const [lo2, lv] = pts[pts.length - 1];
      svg.append(s('circle', { cx: xd(lo2), cy: y(lv), r: 4, fill: seriesVar(m.colorSlot),
        stroke: 'var(--surface-1)', 'stroke-width': 2 }));
    } else {
      // Say so, rather than leaving a lone dot that looks like a reading.
      svg.append(s('text', { x: W / 2, y: (H + P.t) / 2, 'text-anchor': 'middle',
        fill: 'var(--text-muted)', 'font-size': 10.5, text: 'no weigh-ins yet' }));
    }

    return h('div', { style: 'border:1px solid var(--border);border-radius:9px;padding:10px' },
      h('div', { style: 'display:flex;align-items:center;gap:7px;margin-bottom:2px' },
        avatar(m, 'sm'),
        h('span', { style: 'font-weight:550;font-size:13px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: m.name }),
        h('span', { class: 'mono', style: 'font-size:13px;font-weight:600',
          text: mode === 'pct' ? pct1(m.totalLostPct) : wt(m.currentKg) })),
      svg);
  };

  return h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px' },
    ranked.map(panel));
}

/* =========================================================================
   Tab: settings
   ========================================================================= */

function tabSettings() {
  const me = ST.me;
  const priv = me.private || {};
  const cfg = ST.config;
  const out = [];

  /* mine */
  const f = {};
  const card = h('div', { class: 'card' });
  const unitSel = h('select', null,
    h('option', { value: 'lb', text: 'lb', selected: priv.unit === 'lb' }),
    h('option', { value: 'kg', text: 'kg', selected: priv.unit === 'kg' }));
  /* photo */
  const picker = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
  picker.addEventListener('change', async () => {
    const file = picker.files && picker.files[0];
    picker.value = '';
    if (!file) return;
    const old = card.querySelector('.err');
    if (old) old.remove();
    try {
      const image = await prepareAvatar(file);
      ST = await api('/avatar', { image });
      render();
    } catch (err) {
      card.append(h('div', { class: 'err' }, icon(ICON.alert, 14), h('span', { text: err.message })));
    }
  });

  add(card, [
    h('div', { class: 'card-head' }, h('h2', { text: 'You' })),
    h('div', { class: 'photo-row' },
      avatar(me, 'lg'),
      h('div', { style: 'flex:1;min-width:0' },
        h('div', { style: 'font-weight:600' }, me.hasAvatar ? 'Your photo' : 'No photo yet'),
        h('div', { class: 'tile-note' }, me.hasAvatar
          ? 'Everyone in the group sees this.'
          : 'Add one so you are not just a letter on the leaderboard.')),
      h('button', { class: 'icon-btn', type: 'button',
        text: me.hasAvatar ? 'Change' : 'Add photo', onclick: () => picker.click() }),
      me.hasAvatar
        ? h('button', { class: 'icon-btn', type: 'button', text: 'Remove',
            onclick: guard(() => card, async () => { ST = await api('/avatar', { remove: true }); render(); }) })
        : null,
      picker),
    h('form', { onsubmit: guard(() => card, async () => {
      ST = await api('/me', {
        name: f.name.value.trim(),
        unit: unitSel.value,
        startWeight: Number(f.start.value),
      });
      render();
    }) },
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', { text: 'Display name' }),
          (f.name = h('input', { type: 'text', value: me.name, maxlength: '40', required: true }))),
        h('label', { class: 'field', style: 'max-width:110px' }, h('span', { text: 'Units' }), unitSel)),
      h('label', { class: 'field' }, h('span', { text: 'Starting weight' }),
        (f.start = h('input', { type: 'number', step: '0.1', min: '1', value: wt(me.startKg), required: true })),
        h('span', { class: 'hint', text: 'Changing this recalculates your targets and everyone sees the new numbers.' })),
      h('button', { class: 'btn', type: 'submit', text: 'Save' })),
  ]);
  out.push(card);

  /* keep your weights to yourself */
  out.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: 'Weight privacy' }),
      me.privateWeights
        ? h('span', { class: 'chip win' }, icon(ICON.lock, 11), 'on')
        : h('span', { class: 'chip', text: 'off' })),
    h('p', { class: 'card-sub' },
      'Hide your actual weights from the rest of the group. Your percentage lost, '
      + 'rank, streaks and steps all stay visible, so you compete exactly as before — '
      + 'the numbers on the scale just stay yours.'),
    h('div', { class: 'seg' },
      h('button', { 'aria-pressed': !me.privateWeights ? 'true' : 'false', text: 'Show my weights',
        onclick: guard(() => card, async () => { ST = await api('/me', { privateWeights: false }); render(); }) }),
      h('button', { 'aria-pressed': me.privateWeights ? 'true' : 'false', text: 'Keep them private',
        onclick: guard(() => card, async () => { ST = await api('/me', { privateWeights: true }); render(); }) })),
    me.privateWeights
      ? h('p', { class: 'card-sub', style: 'margin:14px 0 0' },
          'Others now see your percentages instead of pounds, and you are left off the '
          + 'chart’s Weight view. You still see all of your own numbers everywhere.')
      : null));

  /* private goals */
  out.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { text: 'Private goals' }),
      h('span', { class: 'chip', text: 'never shared' })),
    h('p', { class: 'card-sub' }, 'Your own targets, tracked alongside the group goal. Nobody else sees these.'),
    h('div', { class: 'tiles' },
      h('div', { class: 'tile' },
        h('div', { class: 'tile-label', text: 'Target weight' }),
        h('div', { class: 'tile-value' }, priv.personalTargetKg ? wt(priv.personalTargetKg) : '—',
          priv.personalTargetKg ? h('small', { text: ' ' + unit() }) : null)),
      h('div', { class: 'tile' },
        h('div', { class: 'tile-label', text: 'Weekly steps' }),
        h('div', { class: 'tile-value' }, priv.personalStepGoal ? int(priv.personalStepGoal) : '—'))),
    h('div', { style: 'margin-top:14px' },
      h('button', { class: 'btn ghost', text: 'Edit private goals', onclick: () => openPersonalGoals() }))));

  /* admin */
  if (ST.isAdmin) {
    const a = {};
    const acard = h('div', { class: 'card' });
    add(acard, [
      h('div', { class: 'card-head' },
        h('h2', { text: 'Group settings' }),
        h('span', { class: 'chip' }, icon(ICON.gear, 11), 'admin')),
      h('form', { onsubmit: guard(() => acard, async () => {
        const patch = {
          groupName: a.name.value.trim(),
          startDate: a.start.value,
          targetDate: a.target.value,
          goalPct: Number(a.goal.value),
          weeklyStepTarget: Number(a.steps.value),
        };
        if (a.pw.value) patch.password = a.pw.value;
        ST = await api('/admin/config', patch);
        a.pw.value = '';
        render();
      }) },
        h('label', { class: 'field' }, h('span', { text: 'Group name' }),
          (a.name = h('input', { type: 'text', value: cfg.groupName, maxlength: '60', required: true }))),
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', { text: 'Start date' }),
            (a.start = h('input', { type: 'date', value: cfg.startDate, required: true }))),
          h('label', { class: 'field' }, h('span', { text: 'Target date' }),
            (a.target = h('input', { type: 'date', value: cfg.targetDate, required: true })))),
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', { text: 'Group goal (%)' }),
            (a.goal = h('input', { type: 'number', value: String(cfg.goalPct), min: '0.5', max: '50', step: '0.5', required: true }))),
          h('label', { class: 'field' }, h('span', { text: 'Weekly step target' }),
            (a.steps = h('input', { type: 'number', value: String(cfg.weeklyStepTarget), min: '0', step: '1000', required: true })))),
        h('label', { class: 'field' }, h('span', { text: 'New group password' }),
          (a.pw = h('input', { type: 'password', placeholder: 'Leave blank to keep the current one', minlength: '6' })),
          h('span', { class: 'hint', text: 'Changing it signs everyone else out.' })),
        h('button', { class: 'btn', type: 'submit', text: 'Save group settings' })),
    ]);
    out.push(acard);

    const mcard = h('div', { class: 'card' });
    add(mcard, [
      h('div', { class: 'card-head' }, h('h2', { text: 'Members' })),
      h('div', { class: 'rows' },
        ST.members.map((m) =>
          h('div', { class: 'rrow', style: 'grid-template-columns:30px 1fr auto' },
            avatar(m),
            h('span', { class: 'who' },
              h('span', { class: 'nm' }, m.name, m.isAdmin ? h('span', { class: 'muted', text: ' · admin' }) : null),
              h('span', { class: 'sub', text: `joined ${dshort(m.joinedAt.slice(0, 10))} · ${m.series.length} weigh-in${m.series.length === 1 ? '' : 's'}` })),
            m.id === me.id ? h('span', { class: 'muted', text: 'you' })
              : h('button', { class: 'btn danger', text: 'Remove',
                  onclick: guard(() => mcard, async () => {
                    if (!confirm(`Remove ${m.name} and all their data? This cannot be undone.`)) return;
                    ST = await api('/admin/remove', { userId: m.id });
                    render();
                  }) })))),
    ]);
    out.push(mcard);
  }

  out.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', { text: 'This device' })),
    h('p', { class: 'card-sub' }, `Signed in as ${me.name}. This browser stays signed in for a year.`),
    h('button', { class: 'btn ghost', text: 'Sign out of this device',
      onclick: async () => {
        await api('/signout', {});
        UI.boot = await api('/bootstrap');
        UI.screen = UI.boot.gated ? 'identify' : 'gate';
        if (UI.screen === 'identify') await loadRoster();
        render();
      } })));

  return h('div', null, out);
}

/* =========================================================================
   Modals
   ========================================================================= */

function modal(build) {
  UI.modal = () => {
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' });
    const close = () => { UI.modal = null; render(); };
    const back = h('div', { class: 'backdrop', onclick: (e) => { if (e.target === back) close(); } }, box);
    add(box, build(close, box));
    requestAnimationFrame(() => box.querySelector('input, select, button')?.focus());
    return back;
  };
  render();
}

/* Log or correct a weight on one specific day. The weigh-in day is called out
   explicitly, because it is the only reading the leaderboard reads. */
function openWeightDay(day, currentKg, isWeighIn, week) {
  const me = ST.me;
  modal((close, box) => {
    const input = h('input', { type: 'number', step: '0.1', min: '1', required: true,
      value: currentKg === null || currentKg === undefined ? '' : wt(currentKg),
      placeholder: `0.0 ${unit()}` });
    return [
      h('h2', { text: isWeighIn ? `Week ${week + 1} weigh-in` : 'Extra reading' }),
      h('p', { class: 'lede', text: `${dow(day)}, ${dshort(day)}` }),
      h('div', { class: isWeighIn ? 'note official' : 'note' },
        icon(isWeighIn ? ICON.trophy : ICON.scale, 13),
        h('span', { text: isWeighIn
          ? `This is the one that counts. Pace target for week ${week + 1} is ${wtu(me.goalLine[week])}.`
          : 'This shows on your chart as a lighter point. It does not affect the leaderboard or your weekly numbers.' })),
      h('form', { onsubmit: guard(() => box, async () => {
        const before = ST.me.currentKg;
        ST = await api('/weight', { weight: Number(input.value), day });
        UI.modal = null;
        // Only the official weigh-in earns a reaction; extra readings save quietly.
        if (isWeighIn && ST.me.currentKg !== before) openReveal(week);
        else render();
      }) },
        h('label', { class: 'field' }, h('span', { text: `Weight (${unit()})` }), input),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: close }),
          h('button', { class: 'btn', type: 'submit', text: 'Save' }))),
      currentKg !== null && currentKg !== undefined
        ? h('button', { class: 'btn danger wide', style: 'margin-top:9px', type: 'button',
            text: 'Delete this reading',
            onclick: guard(() => box, async () => {
              ST = await api('/weight/delete', { day });
              UI.modal = null;
              render();
            }) })
        : null,
    ];
  });
}

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

/* The payoff for the week's weigh-in. Shown once, right after saving, so the
   number you just typed actually lands. */
function openReveal(week) {
  const me = ST.me;
  const cfg = ST.config;
  const rank = ST.ranks.weight[me.id];
  const move = me.rankMove || 0;
  const fresh = (me.milestones || []).filter((x) => x.isNew);
  const gained = me.lastWeekLost < -0.02;

  modal((close) => [
    h('div', { class: 'reveal-fig' },
      h('div', { class: `reveal-delta ${me.lastWeekLost > 0.02 ? 'down' : gained ? 'up' : ''}` },
        delta(me.lastWeekLost)),
      h('div', { class: 'hero-label', text: `Week ${week + 1} logged · now ${wtu(me.currentKg)}` })),

    h('div', { class: me.onTrack ? 'note official' : 'note' },
      icon(me.onTrack ? ICON.check : ICON.alert, 13),
      h('span', { text: me.onTrack
        ? me.paceDelta > 0.02
          ? `Ahead of pace by ${wtu(me.paceDelta)}.`
          : 'Right on pace.'
        : `${wtu(-me.paceDelta)} behind the pace line. Week ${me.focusWeek + 1} needs ${wtu(me.needForFocus)}.` })),

    h('div', { class: 'chips' },
      ST.group.memberCount > 1
        ? h('span', { class: 'chip' + (move > 0 ? ' win' : '') },
            move > 0 ? icon(ICON.up, 11) : null,
            move > 0 ? `Up ${move} — now ${ordinal(rank)}` : `Holding ${ordinal(rank)}`)
        : null,
      me.loggedStreak > 1
        ? h('span', { class: 'chip' }, icon(ICON.check, 11), `${me.loggedStreak} weeks logged`)
        : null,
      me.paceStreak > 1
        ? h('span', { class: 'chip win' }, icon(ICON.trophy, 11), `${me.paceStreak} weeks on pace`)
        : null),

    fresh.length
      ? h('div', { class: 'milestone' },
          icon(ICON.sparkle, 15),
          h('div', null,
            h('strong', { text: fresh[fresh.length - 1].label }),
            h('div', { class: 'tile-note', text: 'New this week.' })))
      : null,

    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn wide', type: 'button', text: 'Nice', onclick: close })),
  ]);
}

/* The starting weight goes through /me rather than /weight, so the baseline on
   your profile and the reading on the start date stay the same number. */
function openStartWeight() {
  const cfg = ST.config;
  const me = ST.me;
  modal((close, box) => {
    const input = h('input', { type: 'number', step: '0.1', min: '1', required: true,
      value: wt(me.startKg), placeholder: `0.0 ${unit()}` });
    return [
      h('h2', { text: 'Starting weight' }),
      h('p', { class: 'lede', text: `${dow(cfg.startDate)}, ${dshort(cfg.startDate)} — the day the challenge began` }),
      h('div', { class: 'note' }, icon(ICON.scale, 13),
        h('span', { text: 'Everything you lose is measured from this number, so it is also what the leaderboard compares against.' })),
      h('form', { onsubmit: guard(() => box, async () => {
        ST = await api('/me', { startWeight: Number(input.value) });
        UI.modal = null;
        render();
      }) },
        h('label', { class: 'field' }, h('span', { text: `Weight (${unit()})` }), input),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: close }),
          h('button', { class: 'btn', type: 'submit', text: 'Save' }))),
    ];
  });
}

/* Convenience: open a week's official weigh-in. */
function openWeighIn(week) {
  const cfg = ST.config;
  const w = week === undefined ? cfg.currentWeek : week;
  const day = cfg.weeks[w].weighInDay;
  const hit = (ST.me.daily || []).find((d) => d.day === day);
  UI.weightWeek = w;
  openWeightDay(day, hit ? hit.kg : null, true, w);
}

function openSteps(day, current) {
  modal((close, box) => {
    const input = h('input', { type: 'number', step: '1', min: '0', required: true,
      value: current ? String(current) : '', placeholder: '0' });
    return [
      h('h2', { text: 'Log steps' }),
      h('p', { class: 'lede', text: `${dow(day)}, ${dshort(day)}` }),
      h('form', { onsubmit: guard(() => box, async () => {
        ST = await api('/steps', { day, count: Number(input.value) });
        UI.modal = null;
        render();
      }) },
        h('label', { class: 'field' }, h('span', { text: 'Steps' }), input,
          h('span', { class: 'hint', text: 'Set it to 0 to clear the day.' })),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: close }),
          h('button', { class: 'btn', type: 'submit', text: 'Save' }))),
    ];
  });
}

function openPersonalGoals() {
  const priv = ST.me.private || {};
  modal((close, box) => {
    const wIn = h('input', { type: 'number', step: '0.1', min: '1',
      value: priv.personalTargetKg ? wt(priv.personalTargetKg) : '', placeholder: `e.g. ${wt(ST.me.targetKg)}` });
    const sIn = h('input', { type: 'number', step: '500', min: '0',
      value: priv.personalStepGoal || '', placeholder: `e.g. ${ST.config.weeklyStepTarget}` });
    return [
      h('h2', { text: 'My private goals' }),
      h('p', { class: 'lede', text: 'Your own targets. These stay private and never affect the group leaderboard.' }),
      h('form', { onsubmit: guard(() => box, async () => {
        ST = await api('/me', {
          personalTargetWeight: wIn.value === '' ? null : Number(wIn.value),
          personalStepGoal: sIn.value === '' ? null : Number(sIn.value),
        });
        UI.modal = null;
        render();
      }) },
        h('label', { class: 'field' }, h('span', { text: `Target weight (${unit()})` }), wIn,
          h('span', { class: 'hint', text: `Group target is ${wtu(ST.me.targetKg)}. Leave blank for none.` })),
        h('label', { class: 'field' }, h('span', { text: 'Weekly step goal' }), sIn,
          h('span', { class: 'hint', text: `Group target is ${int(ST.config.weeklyStepTarget)}. Leave blank for none.` })),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: close }),
          h('button', { class: 'btn', type: 'submit', text: 'Save' }))),
    ];
  });
}

/* ---------------------------- go ---------------------------- */

boot();
