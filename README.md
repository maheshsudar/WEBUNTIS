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
  test/smoke.js     ← end-to-end test over stdio
```
