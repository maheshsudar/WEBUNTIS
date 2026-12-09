# Notifications: every setting and every combination

This page explains what `notify.js` sends, when it sends it, and which settings to use for the result you want.
The short version: pick a **recipe** in section 4, copy its settings, and set up the **timer** that goes with it.

All examples use placeholders (`my-school`, `Doe J`, `ABCDEFGHIJKLMNOP`, `SPACE` / `KEY` / `TOKEN`).
**The WebUntis key and the webhook URL are secrets.** Put them only in environment variables (cloud environment,
`.env`, Task Scheduler), never in a file in this repo.

---

## 1. What happens in one run

```
 a timer starts one run  (cloud scheduled task / Task Scheduler / cron / --watch)
        │
        ▼
 read WebUntis ──── fails? ──► print "WebUntis could not be read", change nothing, exit 2
        │
        ▼
 compare with the saved state (what the last run saw)
        │
        ├─ 1) CHANGE CARD  🔔  "what is new or changed since the last run"
        │       needs: webhook set · WEBUNTIS_NOTIFY=changes · something new · not the first run
        │       quiet hours → held (sent by the first run after quiet hours, not lost)
        │
        ├─ 2) PLAN CARD    📚  "the full class plan of one day"
        │       decided by WEBUNTIS_PLAN_MODE  (times / every / changed — see section 2)
        │
        ├─ 3) save the new state  (only keys + short hashes, no school text)
        │
        └─ 4) print the report  (this is what you see in the Claude app for a cloud run)
```

One run can send **0, 1 or 2 cards**: a change card, a plan card, or both (change card first).
The report is always printed, with or without a webhook.

### The two cards

| | 🔔 Change card | 📚 Plan card |
|---|---|---|
| Shows | only what is **new or changed since the last run** | the **complete plan of one day** |
| Covers | cancelled / changed lessons, exams (next 90 days), homework, school messages, absences | the lessons of one day, homework due that day, exams in the next 7 days, today's school messages |
| Strike-through / colours | 🆕 new, ✏️ changed, with old → new values | ~~cancelled~~ in red, **changed** in orange, exams in blue — WebUntis' own marks for that day |
| Switched by | `WEBUNTIS_NOTIFY` | `WEBUNTIS_PLAN_MODE` (+ `PLAN_AT` / `PLAN_EVERY`) |
| Quiet hours | held | held in `every` / `changed`; **not** held in `times` |

The plan card shows a lesson as cancelled or changed even if you already knew about it — it is the state of that day.
The change card tells you **that something changed**, also for days and things the plan card does not show
(an exam in three weeks, new homework, a school message).

---

## 2. Every setting, and when it matters

### Login and basics

| Variable | Example | What it does |
|---|---|---|
| `WEBUNTIS_SERVER` | `my-school.webuntis.com` | WebUntis server. Optional, looked up from the school |
| `WEBUNTIS_SCHOOL` | `my-school` or `1234500` | School login name or school number |
| `WEBUNTIS_USER` | `Doe J` | WebUntis user name |
| `WEBUNTIS_KEY` | `ABCDEFGHIJKLMNOP` | Key from "Access via mobile app". **Secret** |
| `WEBUNTIS_TZ` | `Europe/Berlin` | Time zone for "today" and every time below. **Needed in the cloud** (it runs in UTC) |
| `WEBUNTIS_WEBHOOK_URL` | `https://chat.googleapis.com/v1/spaces/SPACE/messages?key=KEY&token=TOKEN` | Where cards go. Not set = no cards, only the printed report. **Secret** |
| `WEBUNTIS_WEBHOOK_FORMAT` | `googlechat` / `json` | Only to override the automatic choice (Google Chat URL → cards, other URL → JSON) |
| `WEBUNTIS_STATE_BRANCH` | `claude/webuntis-state` | Cloud only: the git branch that keeps the memory. **One per account** |
| `NODE_USE_ENV_PROXY` | `1` | Cloud only: lets Node use the cloud's network proxy |

### Card settings — which one matters in which mode

✅ = used · – = ignored in that mode

| Variable | Default | Change card | Plan `times` | Plan `every` | Plan `changed` |
|---|---|:-:|:-:|:-:|:-:|
| `WEBUNTIS_NOTIFY` (`changes` / `off`) | `changes` | ✅ | – | – | – |
| `WEBUNTIS_PLAN_MODE` (`times` / `every` / `changed`) | `times` | – | ✅ | ✅ | ✅ |
| `WEBUNTIS_PLAN_AT` (e.g. `06:30,18:00`) | empty | – | ✅ | – | – |
| `WEBUNTIS_PLAN_LATE_MINUTES` | `180` | – | ✅ | – | – |
| `WEBUNTIS_PLAN_EVERY` (minutes) | `0` | – | – | ✅ gap between cards | ✅ minimum gap |
| `WEBUNTIS_QUIET` (e.g. `21:00-06:30`) | empty | ✅ held | – **not held** | ✅ held | ✅ held |
| `WEBUNTIS_CHECK_EVERY` (minutes, min 5) | `60` | only for `node notify.js --watch` — it is that mode's own timer | | | |

What each one means, in plain words:

- **`WEBUNTIS_NOTIFY`** — `changes`: send a change card when something is new or changed. `off`: never send a change card.
  The state is still updated, so switching it back on later does not flood you with old news.
- **`WEBUNTIS_PLAN_MODE`** — the switch for plan cards:
  - `times`: send the plan at the clock times in `WEBUNTIS_PLAN_AT`. **No `PLAN_AT` = no plan cards at all.**
  - `every`: send the plan on every run (`PLAN_EVERY=0`), or at most every `PLAN_EVERY` minutes.
  - `changed`: send the plan only when it differs from the last plan card sent (or when the day shown switches).
- **`WEBUNTIS_PLAN_AT`** (`times` only) — a time **before 12:00 sends today's** plan, **from 12:00 on tomorrow's**.
  `06:30,18:00` = this morning's plan at 06:30, tomorrow's plan at 18:00. Each time is sent once per day.
- **`WEBUNTIS_PLAN_LATE_MINUTES`** (`times` only) — the plan is sent by the first run **at or after** the time, at most
  this many minutes late. With hourly runs at :35, `PLAN_AT=06:30` is sent at 06:35.
- **`WEBUNTIS_PLAN_EVERY`** (`every` / `changed`) — minutes since the last plan card. `0` = no limit.
  Use `0`, or a little **less** than the gap between runs: with hourly runs, `60` can skip a run when a run starts a
  minute early (07:35 → 08:34 is only 59 minutes). `55` is safe.
- **`WEBUNTIS_QUIET`** — no cards in this window (it may cross midnight). Held change cards come with the first run
  after it. `every` / `changed` plans are skipped during it. `times` plans are **not** held — a `PLAN_AT` inside quiet
  hours is still sent (checked, see section 7).
- **`WEBUNTIS_CHECK_EVERY`** — only used by `node notify.js --watch` (the script's own loop on an always-on computer).
  A cloud task or Task Scheduler ignores it; their own schedule is the timer.

### Which day the plan card shows

| Mode | Day shown |
|---|---|
| `times` | before 12:00 → **today**; from 12:00 → **tomorrow**. No lessons that day → nothing sent |
| `every` / `changed` | before 12:00 → **today** if there is school; otherwise **tomorrow**; otherwise the **next visible school day** |

The school decides how far ahead you can see. If it shows only the current week, on Friday afternoon and at the weekend
there may be **no visible school day** — the report then says "no school day visible - nothing to send". That is not a bug.

---

## 3. All combinations at a glance

`NOTIFY` × `PLAN_MODE`, with a webhook set. "Run" = one start by your timer.

| | `PLAN_MODE=times` + `PLAN_AT` | `times` **without** `PLAN_AT` | `every` | `changed` |
|---|---|---|---|---|
| **`NOTIFY=changes`** | 🔔 on news + 📚 at the set times | 🔔 on news only (**no plan cards**) | 🔔 on news + 📚 **every run** | 🔔 on news + 📚 when the plan changes |
| **`NOTIFY=off`** | 📚 at the set times only | nothing (report only) | 📚 every run only | 📚 when the plan changes only |
| **no webhook** | report only | report only | report only | report only |

Read it like this: **row = do you want change cards, column = when do you want the full plan.**
With `NOTIFY=off` you still see cancellations and changes **for the day on the plan card**, but nothing about exams,
homework, messages or other days.

---

## 4. Recipes — copy the settings that fit

Every recipe needs the login block plus its own lines:

```
WEBUNTIS_SERVER=my-school.webuntis.com
WEBUNTIS_SCHOOL=my-school
WEBUNTIS_USER=Doe J
WEBUNTIS_KEY=ABCDEFGHIJKLMNOP
WEBUNTIS_TZ=Europe/Berlin
WEBUNTIS_WEBHOOK_URL=https://chat.googleapis.com/v1/spaces/SPACE/messages?key=KEY&token=TOKEN
```

In a **Claude cloud environment** also add:

```
NODE_USE_ENV_PROXY=1
WEBUNTIS_STATE_BRANCH=claude/webuntis-state
```

| # | I want… | Settings (add to the block above) | Timer | Cards per day (hourly 06:35–20:35) |
|---|---|---|---|---|
| A | **every hour: all changes + the full plan** | `WEBUNTIS_PLAN_MODE=every` `WEBUNTIS_PLAN_EVERY=0` `WEBUNTIS_NOTIFY=changes` `WEBUNTIS_QUIET=21:00-06:30` | hourly | 15 plan cards + a change card in each hour with news |
| B | changes only, no plan | `WEBUNTIS_NOTIFY=changes` `WEBUNTIS_QUIET=21:00-06:30` (no `PLAN_MODE`, no `PLAN_AT`) | hourly | only when something changes |
| C | plan in the morning and evening + changes | `WEBUNTIS_PLAN_MODE=times` `WEBUNTIS_PLAN_AT=06:30,18:00` `WEBUNTIS_NOTIFY=changes` `WEBUNTIS_QUIET=21:00-06:30` | runs shortly after each time (e.g. hourly at :35) | 2 plan cards + change cards on news |
| D | plan only when it changes + changes | `WEBUNTIS_PLAN_MODE=changed` `WEBUNTIS_PLAN_EVERY=0` `WEBUNTIS_NOTIFY=changes` `WEBUNTIS_QUIET=21:00-06:30` | hourly | about 2 plan cards (today's in the morning, tomorrow's from 12:00) + one more each time the plan changes, + change cards |
| E | only the plan, every hour, no change cards | `WEBUNTIS_PLAN_MODE=every` `WEBUNTIS_PLAN_EVERY=0` `WEBUNTIS_NOTIFY=off` `WEBUNTIS_QUIET=21:00-06:30` | hourly | 15 plan cards |
| F | no cards, just read the report in the Claude app | leave out `WEBUNTIS_WEBHOOK_URL` | cloud task | none — open the session in the app |
| G | check **every 5 minutes** | recipe B or D, plus `WEBUNTIS_PLAN_EVERY=60` if you use `every` | **not the cloud** (max hourly): Task Scheduler / cron every 5 min, or `node notify.js --watch` with `WEBUNTIS_CHECK_EVERY=5` | as B / D — **don't** use `every` with `PLAN_EVERY=0` here: that is 12 plan cards an hour |

### A day with recipe A (hourly at :35, quiet 21:00–06:30)

```
 06:35  📚 today's plan          + 🔔 anything that changed overnight (held during quiet hours)
 07:35  📚 today's plan          + 🔔 only if something changed since 06:35
  ...                              (same every hour)
 11:35  📚 today's plan
 12:35  📚 TOMORROW's plan       ← switch at 12:00
  ...
 20:35  📚 tomorrow's plan
 21:00–06:30  quiet: no cards; news waits for 06:35
```

A run with news sends **two separate cards** (🔔 first, then 📚). There is no single combined card yet.

---

## 5. Timers — who starts the runs

| Where | Timer | Shortest gap | Works with the PC off | Push on the phone |
|---|---|---|---|---|
| **Claude cloud scheduled task** | the task's schedule; prompt from [`cloud/PROMPT.md`](cloud/PROMPT.md) | **1 hour** | ✅ | through the Google Chat app (the Claude app itself shows the session, no push) |
| Windows Task Scheduler / macOS launchd / cron | runs `node notify.js` | any (e.g. 5 min) | ❌ | through Google Chat |
| `node notify.js --watch` | `WEBUNTIS_CHECK_EVERY` | 5 min | ❌ stops when the PC sleeps or the window closes | through Google Chat |

`WEBUNTIS_CHECK_EVERY` only does something with `--watch`. For the cloud, set the schedule in the task itself
(e.g. hourly at :35 from 06:35 to 20:35). Every cloud run uses your Claude plan's usage and adds a session to the list.

---

## 6. First start in the cloud — and what can go wrong

```
 1. environment WITHOUT WEBUNTIS_WEBHOOK_URL ─► run the task twice
        run 1: "First run: ... saved as the starting point"   + "_State saved._"
        run 2: "Nothing new" (or the news)                     + "_State saved._"
 2. add WEBUNTIS_WEBHOOK_URL, and chat.googleapis.com to the allowed domains
 3. next run sends cards
```

| You see | Meaning | What to do |
|---|---|---|
| `_State saved._` | memory kept in the state branch | nothing |
| `**State NOT saved**` | the cloud could not push the state branch | Fix this first. Without saved state **every run is a first run**: change cards **never** arrive (a first run reports nothing as new), and `changed` / `times` plans may be sent again on every run |
| `WebUntis could not be read` (exit 2) | login, network or WebUntis problem | nothing changed; the next run tries again. Check `*.webuntis.com` is in the allowed domains |
| `webuntis-notify: ...` (exit 1) | a setting is wrong (e.g. `PLAN_MODE=evry`) | fix the variable named in the message |
| `... NOT sent: ...` (exit 3) | the webhook failed | that card is tried again on the next run |
| `Plan (every): no school day visible` | weekend / the school hides next week | expected, see section 2 |

**With `PLAN_MODE=changed`, after step 2:** runs without a webhook still record the plan as "sent". So the first plan
card after adding the webhook comes when the plan changes or the day shown switches (at 12:00 or the next morning),
not straight away. `every` and `times` do not have this delay.

---

## 7. Test without sending real cards

```
node notify.js --no-save                  # report only, state not changed
```

**`--no-save` still sends cards if `WEBUNTIS_WEBHOOK_URL` is set.** For a test without posts, leave the webhook out
(or point it at a local test receiver). To try a given time of day, set `WEBUNTIS_FAKE_NOW=2026-12-09T22:05`
(tests only).

Checked on 2026-12-09 with a local test receiver and the fake clock:

| Test | Result |
|---|---|
| default `PLAN_MODE`, no `PLAN_AT`, one new item | only the 🔔 change card was sent — no plan card |
| `times`, `PLAN_AT=22:00`, quiet `21:00-06:30`, run at 22:05 | change card **held**, plan card **sent** |
| `every`, same quiet hours, run at 22:05 | change card **held**, plan card **held** |
| `--no-save` with a webhook set | the cards **were posted** |
