# WeighIn

A private weight-loss and step challenge for a group of friends. Self-hosted,
one Node process, one SQLite file, **zero npm dependencies**.

Everyone picks a start date and a group goal (say 3% of body weight by a target
date), logs a weight once a week, logs steps whenever, and the app works out who
is winning and who is drifting.

![Leaderboard](docs/screenshots/leaderboard.png)

<p align="center"><img src="docs/screenshots/phone.png" alt="WeighIn on a phone in the light, dark and fae themes" width="800"></p>

<details>
<summary>More screenshots</summary>

**My progress** (fae theme): your numbers, the chase, streaks, the week's weigh-in and your trend against the pace line.

![My progress](docs/screenshots/my-progress.png)

**Step race** (dark theme): this week's ranking against the weekly target, a day grid to log steps, and everyone's totals by week.

![Step race](docs/screenshots/step-race.png)

</details>

*Screenshots use made-up demo data.*

---

## Requirements

Node **22.5 or newer** (it uses the built-in `node:sqlite` module — nothing to
install). Check with:

```bash
node --version
```

## Running it

```bash
node server.js
```

Then open http://localhost:8080. On Windows you can double-click `start.bat`.

The first person to open the page gets the setup screen: group name, start date,
target date, group goal %, weekly step target, and the **group password**. After
that, the setup screen is gone for good.

Options, all optional. A command-line flag beats the environment variable:

| Flag | Variable | Default | Meaning |
|---|---|---|---|
| `--port=N` | `PORT` | `8080` | Port to listen on |
| `--host=X` | `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` to keep it local-only) |
| `--trust-proxy` | `TRUST_PROXY=1` | off | Read the visitor's real IP from `CF-Connecting-IP` / `X-Forwarded-For`. **Only enable when a trusted proxy really is in front** — otherwise anyone can forge those headers and walk straight past the login throttle |
| — | `WEIGHIN_DATA` | `./data` | Where `weighin.db` lives |

```bash
node server.js --port=3000
```

## How your friends get in

1. Send them the URL and the group password.
2. They enter the password once, then either tap their name or create a profile
   with their starting weight and preferred units (lb or kg — per person).
3. A year-long `HttpOnly` cookie remembers them, so from then on they land
   straight on their own dashboard with their own numbers.

"Sign out of this device" is in Settings if two people share a browser.

## Hosting it so friends can actually reach it

The server binds to all interfaces, so on your own Wi-Fi people can use the
`Network:` URL printed at startup. To reach it from outside your house, pick one:

- **Tailscale** — install on your box and their phones; simplest and stays private.
- **Cloudflare Tunnel** — `cloudflared tunnel --url http://localhost:8080` gives
  you an HTTPS address with no port-forwarding.
- **A small VPS** — copy the folder up, run it behind Caddy or nginx for TLS.

Put it behind HTTPS if it is reachable from the internet. The session cookie is
`HttpOnly` and `SameSite=Lax`, and it picks up `Secure` automatically once
requests arrive over HTTPS, so plain-HTTP access on your LAN still works.

**If you own a domain, a free Cloudflare Tunnel is the easiest way to put this
on it** — a fixed HTTPS address, no port forwarding, no router configuration,
and nothing for your friends to install. Run `cloudflared` alongside the app,
point a hostname at `http://weighin:8080`, and turn on `--trust-proxy` so the
login throttle sees real visitor IPs.

Note that Tailscale Funnel, while free, cannot serve a custom domain: it only
publishes `machine.your-tailnet.ts.net`. Use Cloudflare Tunnel if you want your
own hostname.

---

## What it tracks

### Per person, on every weigh-in

| Metric | Meaning |
|---|---|
| Lost in total | Start weight minus current, and the same as a % of body weight |
| Last week | Change since the previous weigh-in, signed the way a scale reads |
| Left until target | Current weight minus the group target |
| Needed per week | What is left, spread over the weeks remaining |
| Next week's target | How much to drop to be back on the pace line |
| On track / behind | Current weight against the pace line, with the gap in weight |

Also shown: average loss per week, projected finishing weight at the current
pace, and whether that projection clears the target.

### How the weeks line up

The **start date** is when everyone records their starting weight. That is the
baseline, not a weigh-in — no time has passed yet.

**Weigh-in 1 is seven days later**, because a week has to elapse before there is
a week to measure. Then every seven days after that — **plus one on the target
date itself**, so the last day of the challenge is always measured.

With a Monday start and a target that is not a Monday, you get a short final
stretch rather than an unmeasured tail:

| Day | What it is |
|---|---|
| Mon, start date | Starting weight |
| Mon, +7 days | Weigh-in 1 |
| … | … |
| Mon, +42 days | Weigh-in 6 |
| **Target date** | **Final weigh-in** — even if it is only a few days later |

**The pace line runs in days, not in weigh-ins.** A three-day final stretch is
only ever asked for three days' worth of loss, so a short period is never a
sprint. Step targets pro-rate the same way — a three-day period asks for 3/7 of
the weekly target, not all of it.

Set the target a whole number of weeks after the start and every period is seven
days. Set it anywhere else and only the last one is short.

### Weigh-in days vs extra readings

You can record a weight on **any day** of the challenge, but only one of them
counts. The day that opens each week — the same weekday as the start date — is
that week's **official weigh-in**, and it is the only reading the leaderboard,
the pace line and every metric are computed from.

Everything else is an extra reading. It appears on the chart as a small
translucent dot so you can see the week's wobble, and on a single-person chart a
faint thread joins them all — but it never moves your ranking, and a Thursday
low does not overwrite Monday's number.

In the day grid the weigh-in day is ringed and labelled with its week number, so
it is always obvious which entry you are editing. Use the arrows above the grid
to go back and fill in earlier weeks.

### The pace line

Everyone gets a straight line from their starting weight to their target,
divided evenly across the challenge. Week *w*'s target is the point on that
line, so "on track" means at or below it. This is what the grey line on the
chart is, and what the marker on every progress bar points at.

### Leaderboard

Ranked by **percent of starting body weight lost**, not absolute pounds, so a
140 lb member and a 270 lb member compete fairly. Ties share the better rank.
Tap any row to expand the full metric set for that person.

### Steps

Log any day of any week so far — arrows above the day grid move between weeks,
stopping at the start of the challenge and at the current week. Correct a day
later if your watch disagrees. The race view ranks everyone for the current week
or the whole challenge, marks who has cleared the weekly target, and there is a
per-week grid of everybody's totals.

### Coming from another tracker

You can start the challenge in the past and fill in the history:

1. Set the **start date** back to when you actually began (Settings, admin only).
2. Each person enters their weight from that date as their **starting weight**.
3. Weigh-ins: the "Log a weigh-in" dropdown lists every week up to now, so pick
   an earlier one and enter it. Anyone with gaps sees a card on their dashboard
   listing the missing weeks — tap one to fill it in.
4. Steps: use the arrows above the day grid to walk back to an earlier week.

Nobody can enter data on anyone else's behalf, and nothing can be logged for a
date in the future.

### Weight privacy

Settings → **Weight privacy** lets a member keep their actual weights off the
shared views. Their percentage lost, rank, movement, streaks, milestones and all
step data stay visible, so the competition is unchanged — only the number on the
scale is withheld.

For a private member, other people see:

- percentages everywhere a weight would normally appear, including in the
  expanded metric card
- `••` instead of weights in the table view
- no line in the chart's **Weight** view (they appear normally in **% lost**),
  with a note saying how many members are held back and why

They always see all of their own numbers. Because the leaderboard ranks on
percentage anyway, nothing about competing depends on the absolute figures.

Two knock-on choices keep this from leaking by arithmetic: the group total is
shown as a **percentage only** — a group total plus your own number would give
away everyone else's by subtraction in a small group — and the weekly **awards
are percentages** for everyone rather than pounds.

> This is enforced in the interface, not in the API: the numbers still reach the
> browser, so someone determined could read them from developer tools. It hides
> weights from plain sight, which is what it is for. Stripping them server-side
> would also mean a private member could not appear in the Weight chart at all.

### Private goals

Each person can set their own target weight and weekly step goal. These live on
that person's own dashboard, are never included in any group total, and are not
sent to anyone else's browser — the server strips them per request.

### Reminders

In-app, no email setup: a banner on your dashboard while the current week's
weigh-in is missing, a dot on the tab, and a "still to weigh in" list on the
leaderboard so the group can see who is holding things up.

---

## Profile photos

Settings → **Add photo**. The browser centre-crops to a square and re-encodes to
a 256px JPEG *before* uploading, so a 5 MB phone picture arrives as roughly
25 KB. Without a photo you get your initials on your colour, and the initials
stay underneath as the fallback if an image ever fails to load.

Photos are stored in SQLite rather than on disk, which keeps `data/weighin.db`
the single thing you need to back up and means the container needs no extra
writable path.

Uploads are checked by their actual magic bytes, not the declared type, and only
JPEG and PNG are accepted — SVG is refused because it can carry scripts. They
are served same-origin with `nosniff`, and require a valid group session, so the
photos are no more public than the rest of the group's data.

## The game bits

All derived from the same data — nothing extra is stored.

- **The weigh-in moment.** Saving your official weigh-in shows a reaction: the
  drop, whether you beat the pace line, how far you moved on the board, and any
  milestone you just crossed. Extra readings save quietly.
- **Week in review.** Titles for the week just gone — biggest drop, most steps,
  most improved on their own previous week — plus everyone who beat their pace.
  Deliberately varied: if "biggest drop" were the only award the same person
  would win every week, everyone else would stop caring, and it would quietly
  reward crash-dieting the night before the scale.
- **Rank movement.** A ▲2 beside each position, measured from the last round of
  weigh-ins rather than the calendar — mid-week nobody has logged yet, so a
  calendar comparison would always read as no movement.
- **The chase.** One line naming who is directly ahead of you and what it would
  take to pass them, converted to your own scale.
- **Streaks and milestones.** Weeks logged, weeks on pace, and a ladder of whole
  percents up to the target.

## Themes

The button in the top bar cycles **Light → Dark → Fae**. Before you pick one the
operating system's setting decides; after that your choice is remembered on that
device.

Fae is a dusk-plum ground with parchment ink and jewel-toned series colours
(periwinkle, copper rose, verdigris, antique gold, orchid, moss, amethyst,
garnet), lit by a faint moonlight wash.

All three palettes are validated with the data-viz colour checker against their
own surfaces — lightness band, chroma floor, colourblind separation,
normal-vision separation and 3:1 contrast. **Re-run that validator before
changing any series hex**, in every theme: softening one slot can quietly break
its neighbour's colourblind separation, which is how the fae palette took five
attempts to land.

## Admin

The first person to join is the admin. From Settings they can change the group
name, dates, goal %, weekly step target, the group password (which signs
everyone else out), and remove members.

## Tests

```bash
npm test
```

No framework — three plain Node scripts under `test/`. `calendar` walks the
metrics engine across every day of a challenge checking invariants; `metrics`
uses known-answer cases (someone losing exactly the pace amount must finish
precisely on target; two people of different sizes losing the same percentage
must tie); `edge-cases` covers steps, members who never weigh in, members who
gain, and weight privacy. Worth running after any change to `metrics.js`.

## Files

```
server.js     HTTP server, routing, auth, API, static files
db.js         SQLite schema, settings, password hashing, sessions
metrics.js    All the derived numbers — pace lines, ranks, group totals
public/
  index.html  App shell
  app.js      The whole client
  style.css   Design tokens and layout
data/
  weighin.db  Your data (created on first run)
test/         Invariant and known-answer tests; npm test
```

`metrics.js` is the only place progress is calculated, and it runs on the
server, so every browser sees identical numbers.

## Backups

Stop the server and copy `data/`. That is the whole thing. WAL mode means
`weighin.db-wal` and `weighin.db-shm` may also exist; copy them too, or just
copy the folder while the server is stopped.

## Notes and limits

- Weights are stored in kilograms and converted for display, so people can mix
  lb and kg without the leaderboard breaking.
- Weights are stored one per person per **day**, against the real date. Moving
  the challenge start date therefore re-buckets history truthfully instead of
  relabelling it, and changes which days count as weigh-in days.
- Only the weigh-in day feeds the leaderboard. If you want a different day of
  the week to be the official one, change the challenge start date to that
  weekday — everything re-derives from it.
- A weigh-in more than 40% away from your starting weight is rejected as a typo.
  If your starting weight was genuinely wrong, fix it in Settings.
- Week boundaries follow the start date. If you start on a Tuesday, weeks run
  Tuesday to Monday.
- Failed group-password attempts are throttled to 12 per IP per 15 minutes.
- One shared password means anyone with it can pick any name on the roster. That
  is fine for friends; it is not a security boundary between members.

## Licence

MIT — see [LICENSE](LICENSE).
