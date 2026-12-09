# WebUntis MCP server

Lets an AI agent (Claude Desktop, Claude Code, or any MCP client) **read** a WebUntis account:
timetable, cancellations and changes, exams, homework, absences, messages of the day, and a
per-subject analysis. **Read only**: it never changes anything in WebUntis.

Works on **macOS and Windows** (and Linux). Needs only **Node.js 18 or newer**.

```
 Claude / agent ──stdio──► webuntis-mcp (node, on your computer) ──HTTPS──► <your-school>.webuntis.com
                              │
                              └─ logs in with user + one-time code made from your key (like an authenticator app)
```

---

## Setup: you only enter your login

1. **Install Node.js** (LTS) from <https://nodejs.org> if `node -v` does not show v18 or newer.
2. **Get this folder** onto your computer (unzip it or `git clone` it) and keep it there. Claude runs it from that place.
3. **Get your WebUntis key.** Log in to WebUntis in the browser → click your name (profile) →
   tab **"Freigaben" / "Sharing"** → **"Zugriff über Untis Mobile" / "Access via mobile app"** → **"Anzeigen" / "Display"**.
   It shows **school, user name and key** (and a QR code).
4. **Start the setup** - double-click the file for your system:

   | Mac | Windows |
   |---|---|
   | **`setup.command`**. The first time, macOS may block it as a downloaded file: **right-click → Open → Open**. | **`setup.cmd`** |

   Or in a terminal, in this folder: `node setup.js`.

   It asks for:
   - **school**: login name (`my-school`) or school number (`1234500`). A name search also works, and you pick from a list.
   - **user name**: exactly as in WebUntis.
   - **key**: the 16-character key. Your typing is hidden.

   Or paste the **QR link** (`untis://setschool?...`) instead of the three values.

   The script then **logs in once to check**, and adds the server to **Claude Desktop**, **Claude Code**, or both.
   It backs up the Claude Desktop config before it changes it.
5. **Restart Claude Desktop** completely (quit it from the tray or menu bar too).
6. Ask Claude something like *"What lessons do I have today?"*.

**Several children or accounts?** Run `node setup.js` again and give each one its own connection name,
for example `webuntis-anna` and `webuntis-ben`.

---

## Tools the agent gets

| Tool | What it gives | Default range |
|---|---|---|
| `webuntis_profile` | who is logged in, class, children (parent accounts), school years, holidays, time grid | - |
| `webuntis_timetable` | lessons with subject, teacher, room, status, cancelled / changed, substitute or room change, exam, texts. `only_changes=true` gives only the special ones | today |
| `webuntis_timetable_summary` | **analysis**: per subject planned / held / cancelled / changed lessons and exams, plus cancellation % | last 30 days |
| `webuntis_exams` | class tests and exams | today → +60 days |
| `webuntis_homework` | homework with subject, given and due dates, text, completed flag | −14 → +14 days |
| `webuntis_absences` | absences with reason and excused flag | school year start → today |
| `webuntis_messages_of_day` | school notices for a day | today |
| `webuntis_lookup` | decode short codes: subjects, teachers, rooms, classes | - |
| `webuntis_search_school` | find a school's login name and server (no login needed) | - |

Dates are `YYYY-MM-DD`. All times are **local school time**, as shown in WebUntis.

Example questions:
- "Which lessons were cancelled this week, and which subject loses the most?"
- "List all upcoming exams and the homework due before each one."
- "How many absences this school year, and how many are not excused yet?"

---

## Updates: "what's new" (`notify.js`)

`notify.js` checks WebUntis and prints **only what is new or changed since the last check**: cancelled or changed
lessons, new or changed exams, new homework, school messages, absences. It also prints the exams of the next 7 days and
the next school day.

```
node notify.js                 # report (Markdown), saves the state in .webuntis-state.json
node notify.js --json          # same as JSON
node notify.js --no-save       # test run, state not changed (still SENDS cards if WEBUNTIS_WEBHOOK_URL is set)
```

**All settings and combinations, with ready-to-copy recipes: [NOTIFICATIONS.md](NOTIFICATIONS.md).**

| Behaviour | Why |
|---|---|
| First run = baseline, reports nothing as new | Otherwise everything would be "new" |
| Regular lessons are not tracked, only cancelled / changed / exam / lessons with text | When the visible week moves, 30 regular lessons appear - that is not news |
| Ticking homework "done" is not news | Only content changes count |
| If WebUntis cannot be read, the state is **not** changed (exit code 2) | The next run compares against the last good state |
| The state holds only keys, short hashes and dates - **no school text, no names** | It can be stored safely, even in a private repo |
| `WEBUNTIS_TZ` (e.g. `Europe/Berlin`) sets "today" | Cloud machines run in UTC |

### Run it hourly in the cloud (Claude Code cloud scheduled task)

Works with the PC switched off. The result shows up as a session in the Claude app (also on the phone, Code tab).
**There is no push notification** for cloud runs - you see it when you open the app.

```
 cloud (on schedule) ─► fresh clone of your GitHub repo ─► bash cloud/run.sh
      │                                                        ├─ state from branch claude/webuntis-state
      │                                                        ├─ node notify.js  ─► WebUntis
      │                                                        └─ new state back to claude/webuntis-state
      └─ Claude shows the report as a session ─► 📱 Claude app (Code tab)
```

1. **Put this folder in a PRIVATE GitHub repo** on your own account.
2. In **claude.ai/code**, connect GitHub (or run `/web-setup` in Claude Code).
3. **Create a cloud environment** for it:
   - Network: **Limited**, keep "allow package managers" on, and add allowed domains `*.webuntis.com` and `mobile.webuntis.com`.
   - Environment variables: `WEBUNTIS_SERVER`, `WEBUNTIS_SCHOOL`, `WEBUNTIS_USER`, `WEBUNTIS_KEY`, `WEBUNTIS_TZ=Europe/Berlin`.
     Anyone who can use this environment can read them - keep the environment to yourself.
   - Setup script: `npm ci --omit=dev`
4. **Create the scheduled task** (`/schedule` in Claude Code, or **Scheduled** in claude.ai/code) on that repo and
   environment. Use the prompt in [`cloud/PROMPT.md`](cloud/PROMPT.md) - copy it as it is. It makes Claude show the
   report unchanged, in the same layout as the Google Chat card (update list, lesson table, homework, exams).

   Schedule: every run uses your plan's usage and adds a session to the list. With `WEBUNTIS_PLAN_AT` set, add runs
   shortly after each plan time (e.g. 06:35 and 18:05), plus a few for changes during the day.
5. **Run it once now**: the first run says "First run: ... saved as the starting point". The second run should say
   "Nothing new" or list the news.

**Several people or accounts:** other people fork this repo and use their own fork, cloud environment and webhook.
For several accounts in **one** repo (e.g. two children), give each cloud environment its own memory branch:
`WEBUNTIS_STATE_BRANCH=claude/webuntis-state-anna`, `...-ben` (keep the `claude/` prefix). Never let two accounts share
one state branch - they would overwrite each other's memory.

If a run ends with **"State NOT saved"**, the cloud session was not allowed to push the branch `claude/webuntis-state`.
Then every run is a first run: change cards never arrive and plan cards may repeat. Fix this before adding a webhook.

### Notifications to a webhook (Google Chat cards) and timers

`notify.js` can also **send** its results. Everything is set with environment variables.
The full guide - which setting matters in which mode, every combination, recipes and a day timeline - is in
**[NOTIFICATIONS.md](NOTIFICATIONS.md)**.

| Variable | Example | What it does |
|---|---|---|
| `WEBUNTIS_WEBHOOK_URL` | `https://chat.googleapis.com/v1/spaces/.../messages?key=...&token=...` | Where to send. A Google Chat webhook gets **cards**; any other URL gets plain JSON. **This URL is a secret** - never put it in the repo |
| `WEBUNTIS_WEBHOOK_FORMAT` | `googlechat` or `json` | Only needed to override the automatic choice |
| `WEBUNTIS_PLAN_MODE` | `times` (default), `every`, `changed` | **The switch** for the class plan: `times` = at `WEBUNTIS_PLAN_AT`; `every` = on every run (or at most every `WEBUNTIS_PLAN_EVERY` minutes); `changed` = on a run only when the plan differs from the last card sent |
| `WEBUNTIS_PLAN_EVERY` | `0` (default) / `30` | Minutes. For `every`: the gap between plan cards (0 = every run). For `changed`: the minimum gap |
| `WEBUNTIS_PLAN_AT` | `06:30,18:00` | When to send the **class plan**. A time before 12:00 sends **today's** classes, from 12:00 on **tomorrow's**. Nothing is sent if that day has no lessons visible |
| `WEBUNTIS_PLAN_LATE_MINUTES` | `180` (default) | A plan is sent at the first run **at or after** its time, at most this many minutes late |
| `WEBUNTIS_NOTIFY` | `changes` (default) or `off` | Send a card when something is new or changed (cancellations, room / teacher changes, exams, homework, messages, absences) |
| `WEBUNTIS_QUIET` | `21:00-06:30` | No change cards in this window. They are **held, not lost** - the first run after it sends them |
| `WEBUNTIS_CHECK_EVERY` | `60` (default, minutes, min 5) | Only for `node notify.js --watch` - its own timer on an always-on computer |
| `WEBUNTIS_TZ` | `Europe/Berlin` | The time zone for all times above |
| `WEBUNTIS_STATE_BRANCH` | `claude/webuntis-state` (default) | Cloud only: the branch that keeps the memory. One per account |

```
 every run ─► read WebUntis ─► new / changed?  ── yes, not quiet ──► 🔔 update card
                            └─ plan time reached today? ── yes ──► 📚 class plan card (today / tomorrow)
            state saved only for what was really sent - a failed send is tried again next run
```

**Which day the plan shows** (modes `every` / `changed`, and the report): before 12:00 today (if there is school),
otherwise tomorrow, otherwise the next visible school day. Quiet hours also hold these plan cards.

**Plan card:** one row per lesson, double lessons merged (08:00 – 09:30), cancelled lessons struck through in red,
changes in orange, exams in blue, extra events with their text. The notification preview shows a one-line summary.

**Timers - who starts the runs:**

| Where | Timer | Notes |
|---|---|---|
| Claude cloud scheduled task | the task's schedule | Needs runs shortly after each `WEBUNTIS_PLAN_AT` time - e.g. hourly 06:00-20:00. Plans and changes go to the webhook, so you get a **push on the phone** through the Google Chat app |
| Always-on computer | `node notify.js --watch` + `WEBUNTIS_CHECK_EVERY` | Stops when the computer sleeps or the window closes |
| Windows Task Scheduler / macOS launchd / cron | the OS timer runs `node notify.js` | Most robust on a PC |

**Cloud setup with a webhook - in this order:**
1. First runs **without** `WEBUNTIS_WEBHOOK_URL`. Check the run ends with "_State saved._".
   (If the state cannot be saved, every run is a first run: no change cards, and plan cards may repeat.)
2. Then add `WEBUNTIS_WEBHOOK_URL` and `WEBUNTIS_PLAN_AT` to the environment variables, and add
   `chat.googleapis.com` to the allowed domains.

The report printed by each run has a **Delivery** section saying what was sent - it shows only the webhook's host,
never the URL.

---

## Use with Codex (OpenAI) or other MCP clients

The server is a standard **stdio MCP server**, and `notify.js` is a plain Node.js script, so both work outside Claude.
`setup.js` only writes the Claude settings - for Codex add this to `~/.codex/config.toml` (Windows: `%USERPROFILE%\.codex\config.toml`):

```toml
[mcp_servers.webuntis]
command = "node"                                   # Mac: full path from `which node`
args = ["/full/path/to/webuntis-mcp/src/server.js"]
env = { WEBUNTIS_SCHOOL = "my-school", WEBUNTIS_USER = "Doe J", WEBUNTIS_KEY = "ABCDEFGHIJKLMNOP", WEBUNTIS_TZ = "Europe/Berlin" }
```

Not tested with Codex yet (Codex is not installed on the build machine). For a schedule outside Claude, run
`node notify.js` from Windows Task Scheduler, macOS launchd or cron, or keep `node notify.js --watch` running.

---

## Things to know

| Topic | Detail |
|---|---|
| **The school decides what you can see** | Many schools only show students a limited timetable window, for example **only the current week**. Outside that window WebUntis returns nothing. The timetable tools then return `visible_range` and a `warning`, so "0 lessons" is not read as "no school". Exams, homework and absences usually go further back and ahead. |
| **The key = your password** | Anyone with user + key can read the account. `setup.js` stores it in plain text in the Claude settings on your computer (`claude_desktop_config.json` / Claude Code user config). Do not share those files or put them in Git. If a key leaks, make a new one in WebUntis (same "Access via mobile app" page). |
| **Node.js updated or moved** | The Claude settings point to the Node.js that ran the setup. After installing a different Node version (or with nvm), run the setup again. |
| **Computer clock** | The login code is time based. If the clock is several minutes off, the login fails (`bad credentials`). |
| **Parent accounts** | Supported in the code (children are listed in `webuntis_profile`, choose one with `student_id`) but **not tested yet**. Only a student account was tested. |
| **Password login** | Not supported. Use the key from "Access via mobile app". |
| **Read only** | Only reading API calls are used. Nothing is written to WebUntis. |
| **Unofficial API** | This uses the same API as the Untis Mobile app, which Untis does not document publicly. Untis could change it. |

---

## Manual setup (without `setup.js`)

The server reads four environment variables:

| Variable | Example | Needed |
|---|---|---|
| `WEBUNTIS_SCHOOL` | `my-school` (login name) or `1234500` (school number) | yes |
| `WEBUNTIS_USER` | `Doe J` | yes |
| `WEBUNTIS_KEY` | `ABCDEFGHIJKLMNOP` | yes |
| `WEBUNTIS_SERVER` | `my-school.webuntis.com` | no, looked up from the school |
| `WEBUNTIS_QR` | `untis://setschool?url=...&school=...&user=...&key=...` | instead of the above |

Run `npm install` once in the folder, then add one of these.

**Claude Desktop** (`claude_desktop_config.json`, in `~/Library/Application Support/Claude/` on Mac, `%APPDATA%\Claude\` on Windows):

```json
{
  "mcpServers": {
    "webuntis": {
      "command": "/full/path/to/node",
      "args": ["/full/path/to/webuntis-mcp/src/server.js"],
      "env": {
        "WEBUNTIS_SCHOOL": "my-school",
        "WEBUNTIS_USER": "Doe J",
        "WEBUNTIS_KEY": "ABCDEFGHIJKLMNOP"
      }
    }
  }
}
```

- **Mac:** use the full path from `which node` (for example `/opt/homebrew/bin/node`). Claude Desktop does not see your shell PATH, so plain `node` often fails there.
- **Windows:** write paths with `\\` or `/`, for example `C:\\Program Files\\nodejs\\node.exe`.

**Claude Code:**

```
claude mcp add webuntis --scope user -e WEBUNTIS_SCHOOL=my-school -e "WEBUNTIS_USER=Doe J" -e WEBUNTIS_KEY=ABCDEFGHIJKLMNOP -- node /full/path/to/webuntis-mcp/src/server.js
```

**Other MCP clients:** it is a normal stdio server. Command `node`, argument `src/server.js`, plus the env variables above.

---

## Check that it works

```
# Mac / Linux
WEBUNTIS_SCHOOL=my-school WEBUNTIS_USER="Doe J" WEBUNTIS_KEY=ABCDEFGHIJKLMNOP npm test

# Windows PowerShell
$env:WEBUNTIS_SCHOOL="my-school"; $env:WEBUNTIS_USER="Doe J"; $env:WEBUNTIS_KEY="ABCDEFGHIJKLMNOP"; npm test
```

The test starts the real server over stdio and calls every tool once.

## Troubleshooting

| Message | Meaning / fix |
|---|---|
| `bad credentials (code -8504)` or `-8998` | Wrong user or key, or the computer clock is wrong |
| `School "..." not found exactly` | Use the login name from the WebUntis URL (`?school=...`) or the school number |
| `Too many schools match` | Type more of the school name |
| `no right (code -8509)` | The school does not allow this account to see that data |
| Claude Desktop shows the server as failed | Mac: put the full `which node` path in `command`. Both: restart Claude Desktop fully. The log is in Claude Desktop → Settings → Developer |
| `warning: The school only lets this account see ...` | Not an error. The school limits the visible timetable window |

## Files

```
webuntis-mcp/
  setup.command     ← Mac: double-click to start the setup
  setup.cmd         ← Windows: double-click to start the setup
  setup.js          ← the setup: asks for the login, tests it, adds the server to Claude
  src/server.js     ← the MCP server (tools)
  src/webuntis.js   ← WebUntis client: login code, API calls, school search
  notify.js         ← "what's new" check for schedules
  NOTIFICATIONS.md  ← all notification settings, combinations and recipes
  cloud/run.sh      ← one cloud run: state from branch → notify.js → state back
  cloud/PROMPT.md   ← the prompt for the Claude scheduled task
  src/report.js     ← the Markdown report (same layout as the card)
  src/changes.js    ← what counts as new / changed (state = keys + hashes only)
  src/deliver.js    ← webhook cards (Google Chat) / JSON
  src/data.js       ← dates in the school time zone, timetable read
  test/smoke.js     ← end-to-end test over stdio
```
