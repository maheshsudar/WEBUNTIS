#!/usr/bin/env node
// WebUntis MCP server (read only, stdio).
// Settings come from environment variables - see README.md or run `node setup.js`.
// IMPORTANT: never write to stdout here except through the MCP transport. Logs go to stderr.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { WebUntisClient, WebUntisError, configFromEnv, localTime, searchSchools } from "./webuntis.js";

const VERSION = "1.0.0";
const TIME_NOTE = "All times are local school time (wall clock), as shown in WebUntis.";

// ---------- date helpers (local calendar dates, no time zone maths) ----------

function isoDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function today() {
  return isoDate(new Date());
}
function addDays(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
function checkRange(start, end, maxDays) {
  if (daysBetween(start, end) < 0) throw new WebUntisError(`end_date ${end} is before start_date ${start}.`);
  if (daysBetween(start, end) > maxDays) throw new WebUntisError(`Range too long (max ${maxDays} days). Split it into smaller ranges.`);
}

const dateArg = (what) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD")
    .optional()
    .describe(`${what} (YYYY-MM-DD)`);
const studentArg = z
  .number()
  .int()
  .optional()
  .describe("Only for parent accounts with several children: the child's id (see webuntis_profile). Default = the account's own timetable.");

// ---------- client ----------

let client;
function getClient() {
  if (!client) client = new WebUntisClient(configFromEnv());
  return client;
}

// ---------- formatting ----------

function names(map, ids, field = "name") {
  return (ids || []).map((id) => map.get(id)?.[field] ?? (id ? `#${id}` : "-"));
}

function formatPeriod(p, m) {
  const maps = { SUBJECT: m.subjects, TEACHER: m.teachers, ROOM: m.rooms, CLASS: m.klassen };
  const out = { SUBJECT: [], TEACHER: [], ROOM: [], CLASS: [] };
  const changes = [];
  for (const e of p.elements || []) {
    const map = maps[e.type];
    if (!map) continue;
    const now = e.id ? map.get(e.id)?.name ?? `#${e.id}` : "-";
    out[e.type].push(now);
    if (e.orgId && e.orgId !== e.id) {
      const was = map.get(e.orgId)?.name ?? `#${e.orgId}`;
      changes.push({ type: e.type.toLowerCase(), from: was, to: now });
    }
  }
  const is = p.is || [];
  const text = p.text || {};
  return {
    date: localTime(p.startDateTime).slice(0, 10),
    start: localTime(p.startDateTime).slice(11, 16),
    end: localTime(p.endDateTime).slice(11, 16),
    subject: out.SUBJECT.join(", "),
    subject_long: (p.elements || [])
      .filter((e) => e.type === "SUBJECT")
      .map((e) => m.subjects.get(e.id)?.longName || "")
      .join(", "),
    teacher: out.TEACHER.join(", "),
    room: out.ROOM.join(", "),
    class: out.CLASS.join(", "),
    status: is,
    cancelled: is.includes("CANCELLED"),
    changed: is.includes("IRREGULAR") || is.includes("SUBSTITUTION") || changes.length > 0,
    changes,
    exam: p.exam ? { type: p.exam.examtype, name: p.exam.name, text: p.exam.text || "" } : null,
    lesson_text: text.lesson || "",
    substitution_text: text.substitution || "",
    info: text.info || "",
    homework_count: (p.homeWorks || []).length,
    lesson_id: p.lessonId,
    period_id: p.id,
  };
}

async function fetchTimetable(c, start, end, studentId) {
  const m = await c.userAndMaster();
  const t = await c.target(studentId);
  const periods = [];
  let visFrom = null;
  let visTo = null;
  // ask in chunks of at most 7 days - keeps each request small
  for (let s = start; daysBetween(s, end) >= 0; s = addDays(s, 7)) {
    const e = daysBetween(addDays(s, 6), end) < 0 ? end : addDays(s, 6);
    const r = await c.call("getTimetable2017", {
      id: t.id,
      type: t.type,
      startDate: s,
      endDate: e,
      masterDataTimestamp: 0,
      timetableTimestamp: 0,
      timetableTimestamps: [],
    });
    periods.push(...(r.timetable?.periods || []));
    // the school decides how far back / ahead an account may look: WebUntis returns that window
    const ds = r.timetable?.displayableStartDate;
    const de = r.timetable?.displayableEndDate;
    if (ds && de && ds <= de) {
      if (!visFrom || ds < visFrom) visFrom = ds;
      if (!visTo || de > visTo) visTo = de;
    }
  }
  const seen = new Set();
  const lessons = periods
    .filter((p) => (seen.has(p.id) ? false : seen.add(p.id)))
    .sort((a, b) => String(a.startDateTime).localeCompare(String(b.startDateTime)))
    .map((p) => formatPeriod(p, m));
  const visible_range = visFrom ? { from: visFrom, to: visTo } : null;
  let warning;
  if (!visible_range) {
    warning = "The school does not let this account see the timetable for this range. 0 lessons here does NOT mean no school.";
  } else if (visFrom > start || visTo < end) {
    warning = `The school only lets this account see the timetable from ${visFrom} to ${visTo}. Days outside that window come back empty - that does NOT mean no school.`;
  }
  return { lessons, visible_range, warning };
}

// ---------- tool plumbing ----------

function ok(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 1) }] };
}
function fail(e) {
  const msg = e instanceof WebUntisError ? e.message : `Unexpected error: ${e?.message || e}`;
  return { content: [{ type: "text", text: msg }], isError: true };
}
const safe = (fn) => async (args) => {
  try {
    return ok(await fn(args || {}));
  } catch (e) {
    return fail(e);
  }
};
const RO = { readOnlyHint: true, openWorldHint: true };

// ---------- server ----------

const server = new McpServer({ name: "webuntis", version: VERSION });

server.registerTool(
  "webuntis_profile",
  {
    title: "WebUntis profile",
    description:
      "Who is logged in (name, type, id, class, children for parent accounts), the school, school years, holidays and the time grid. Call this first to check the login works.",
    inputSchema: {},
    annotations: RO,
  },
  safe(async () => {
    const c = getClient();
    const m = await c.userAndMaster(true);
    const ud = m.userData;
    const md = m.masterData;
    return {
      server: c.server,
      school: c.school,
      user: {
        display_name: ud.displayName,
        type: ud.elemType,
        id: ud.elemId,
        classes: names(m.klassen, ud.klassenIds),
        children: (ud.children || []).map((ch) => ({ id: ch.id, name: ch.displayName, class_ids: ch.klassenIds })),
        roles: ud.roles,
        rights: ud.rights,
      },
      school_years: (md.schoolyears || []).map((y) => ({ name: y.name, start: y.startDate, end: y.endDate })),
      holidays: (md.holidays || []).map((h) => ({ name: h.longName || h.name, start: h.startDate, end: h.endDate })),
      time_grid: md.timeGrid,
      counts: {
        classes: m.klassen.size,
        teachers: m.teachers.size,
        rooms: m.rooms.size,
        subjects: m.subjects.size,
      },
      note: TIME_NOTE,
    };
  })
);

server.registerTool(
  "webuntis_timetable",
  {
    title: "WebUntis timetable",
    description:
      "Lessons for a date range with subject, teacher, room, class, status (REGULAR, CANCELLED, IRREGULAR, EXAM ...), changes (substitute teacher / room change) and texts. Default: today. Max 120 days per call.",
    inputSchema: {
      start_date: dateArg("First day, default today"),
      end_date: dateArg("Last day, default = start_date"),
      only_changes: z.boolean().optional().describe("true = only cancelled, changed or exam lessons"),
      student_id: studentArg,
    },
    annotations: RO,
  },
  safe(async ({ start_date, end_date, only_changes, student_id }) => {
    const start = start_date || today();
    const end = end_date || start;
    checkRange(start, end, 120);
    const tt = await fetchTimetable(getClient(), start, end, student_id);
    let lessons = tt.lessons;
    if (only_changes) lessons = lessons.filter((l) => l.cancelled || l.changed || l.exam);
    return {
      start_date: start,
      end_date: end,
      visible_range: tt.visible_range,
      ...(tt.warning ? { warning: tt.warning } : {}),
      count: lessons.length,
      lessons,
      note: TIME_NOTE,
    };
  })
);

server.registerTool(
  "webuntis_timetable_summary",
  {
    title: "WebUntis timetable summary",
    description:
      "Analysis over a date range: per subject the number of planned, held, cancelled and changed lessons and exams, plus totals and the cancellation rate. Default: the last 30 days. Max 400 days per call. Note: many schools only show a limited window (e.g. the current week) - check visible_range and warning in the answer.",
    inputSchema: {
      start_date: dateArg("First day, default 30 days ago"),
      end_date: dateArg("Last day, default today"),
      student_id: studentArg,
    },
    annotations: RO,
  },
  safe(async ({ start_date, end_date, student_id }) => {
    const end = end_date || today();
    const start = start_date || addDays(end, -30);
    checkRange(start, end, 400);
    const tt = await fetchTimetable(getClient(), start, end, student_id);
    const lessons = tt.lessons;
    const bySubject = {};
    const total = { planned: 0, held: 0, cancelled: 0, changed: 0, exam_lessons: 0 };
    for (const l of lessons) {
      const k = l.subject_long ? `${l.subject} (${l.subject_long})` : l.subject || "(none)";
      const s = (bySubject[k] ||= { planned: 0, held: 0, cancelled: 0, changed: 0, exam_lessons: 0 });
      for (const t of [s, total]) {
        t.planned++;
        if (l.cancelled) t.cancelled++;
        else t.held++;
        if (l.changed && !l.cancelled) t.changed++;
        if (l.exam) t.exam_lessons++;
      }
    }
    const rate = (c, p) => (p ? Math.round((c / p) * 1000) / 10 : 0);
    const subjects = Object.entries(bySubject)
      .map(([subject, s]) => ({ subject, ...s, cancelled_pct: rate(s.cancelled, s.planned) }))
      .sort((a, b) => b.planned - a.planned);
    const days = new Set(lessons.map((l) => l.date));
    return {
      start_date: start,
      end_date: end,
      visible_range: tt.visible_range,
      ...(tt.warning ? { warning: tt.warning } : {}),
      school_days_with_lessons: days.size,
      totals: { ...total, cancelled_pct: rate(total.cancelled, total.planned) },
      subjects,
      note: "Counts are single lesson periods (a double lesson counts as 2). 'changed' = held but with substitute, room change or other change.",
    };
  })
);

server.registerTool(
  "webuntis_exams",
  {
    title: "WebUntis exams",
    description: "Exams / class tests (Klassenarbeiten) in a date range. Default: today to 60 days ahead.",
    inputSchema: {
      start_date: dateArg("First day, default today"),
      end_date: dateArg("Last day, default today + 60 days"),
      student_id: studentArg,
    },
    annotations: RO,
  },
  safe(async ({ start_date, end_date, student_id }) => {
    const start = start_date || today();
    const end = end_date || addDays(start, 60);
    checkRange(start, end, 400);
    const c = getClient();
    const m = await c.userAndMaster();
    const t = await c.target(student_id);
    const r = await c.call("getExams2017", { id: t.id, type: t.type, startDate: start, endDate: end });
    const exams = (r.exams || [])
      .map((e) => ({
        date: localTime(e.startDateTime).slice(0, 10),
        start: localTime(e.startDateTime).slice(11, 16),
        end: localTime(e.endDateTime).slice(11, 16),
        type: e.examType,
        name: e.name,
        text: e.text || "",
        subject: names(m.subjects, [e.subjectId])[0],
        subject_long: m.subjects.get(e.subjectId)?.longName || "",
        teachers: names(m.teachers, e.teacherIds),
        rooms: names(m.rooms, e.roomIds),
        classes: names(m.klassen, e.klasseIds),
      }))
      .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    return { start_date: start, end_date: end, count: exams.length, exams, note: TIME_NOTE };
  })
);

server.registerTool(
  "webuntis_homework",
  {
    title: "WebUntis homework",
    description: "Homework in a date range with subject, given date, due date, text and completed flag. Default: 14 days back to 14 days ahead.",
    inputSchema: {
      start_date: dateArg("First day, default today - 14 days"),
      end_date: dateArg("Last day, default today + 14 days"),
      student_id: studentArg,
    },
    annotations: RO,
  },
  safe(async ({ start_date, end_date, student_id }) => {
    const start = start_date || addDays(today(), -14);
    const end = end_date || addDays(today(), 14);
    checkRange(start, end, 400);
    const c = getClient();
    const m = await c.userAndMaster();
    const t = await c.target(student_id);
    const r = await c.call("getHomeWork2017", { id: t.id, type: t.type, startDate: start, endDate: end });
    const lessons = r.lessonsById || {};
    const homework = (r.homeWorks || [])
      .map((h) => {
        const l = lessons[h.lessonId] || {};
        return {
          given: h.startDate,
          due: h.endDate,
          subject: names(m.subjects, [l.subjectId])[0],
          subject_long: m.subjects.get(l.subjectId)?.longName || "",
          teachers: names(m.teachers, l.teacherIds),
          text: h.text || "",
          remark: h.remark || "",
          completed: !!h.completed,
          attachments: (h.attachments || []).map((a) => a.name || a.fileName || "attachment"),
        };
      })
      .sort((a, b) => String(a.due).localeCompare(String(b.due)));
    return { start_date: start, end_date: end, count: homework.length, homework };
  })
);

server.registerTool(
  "webuntis_absences",
  {
    title: "WebUntis absences",
    description: "The student's recorded absences with reason, excused flag and text. Default: start of the current school year to today.",
    inputSchema: {
      start_date: dateArg("First day, default start of current school year"),
      end_date: dateArg("Last day, default today"),
      include_excused: z.boolean().optional().describe("default true"),
      include_unexcused: z.boolean().optional().describe("default true"),
    },
    annotations: RO,
  },
  safe(async ({ start_date, end_date, include_excused, include_unexcused }) => {
    const c = getClient();
    const m = await c.userAndMaster();
    const end = end_date || today();
    let start = start_date;
    if (!start) {
      const sy = (m.masterData.schoolyears || []).find((y) => y.startDate <= end && y.endDate >= end);
      start = sy?.startDate || addDays(end, -365);
    }
    checkRange(start, end, 400);
    const r = await c.call("getStudentAbsences2017", {
      startDate: start,
      endDate: end,
      includeExcused: include_excused !== false,
      includeUnExcused: include_unexcused !== false,
    });
    const absences = (r.absences || [])
      .map((a) => ({
        date: localTime(a.startDateTime).slice(0, 10),
        start: localTime(a.startDateTime).slice(11, 16),
        end_date: localTime(a.endDateTime).slice(0, 10),
        end: localTime(a.endDateTime).slice(11, 16),
        reason: a.absenceReason || "",
        text: a.text || "",
        excused: !!a.excused,
      }))
      .sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
    return {
      start_date: start,
      end_date: end,
      count: absences.length,
      excused: absences.filter((a) => a.excused).length,
      unexcused: absences.filter((a) => !a.excused).length,
      absences,
      note: TIME_NOTE,
    };
  })
);

server.registerTool(
  "webuntis_messages_of_day",
  {
    title: "WebUntis messages of the day",
    description: "The school's notices for one day (Nachrichten des Tages). Default: today.",
    inputSchema: { date: dateArg("Day, default today") },
    annotations: RO,
  },
  safe(async ({ date }) => {
    const d = date || today();
    const r = await getClient().call("getMessagesOfDay2017", { date: d });
    const messages = (r.messages || []).map((x) => ({
      subject: x.subject || "",
      text: x.text || "",
      attachments: (x.attachments || []).map((a) => a.name || "attachment"),
    }));
    return { date: d, count: messages.length, messages };
  })
);

server.registerTool(
  "webuntis_lookup",
  {
    title: "WebUntis lookup lists",
    description: "Master data of the school: subjects, teachers, rooms or classes (short code -> long name). Use it to decode short codes.",
    inputSchema: {
      kind: z.enum(["subjects", "teachers", "rooms", "classes"]).describe("Which list"),
      filter: z.string().optional().describe("Optional text to search in short or long name"),
    },
    annotations: RO,
  },
  safe(async ({ kind, filter }) => {
    const m = await getClient().userAndMaster();
    const map = { subjects: m.subjects, teachers: m.teachers, rooms: m.rooms, classes: m.klassen }[kind];
    const f = (filter || "").toLowerCase();
    const items = [...map.values()]
      .map((x) => ({
        id: x.id,
        name: x.name,
        long_name: x.longName || [x.firstName, x.lastName].filter(Boolean).join(" ") || "",
        active: x.active,
      }))
      .filter((x) => !f || x.name?.toLowerCase().includes(f) || x.long_name.toLowerCase().includes(f))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return { kind, count: items.length, items };
  })
);

server.registerTool(
  "webuntis_search_school",
  {
    title: "Find a school",
    description: "Search WebUntis schools by name, town or school number. Gives the login name and server. Needs no login.",
    inputSchema: { query: z.string().min(3).describe("School name, town or school number") },
    annotations: RO,
  },
  safe(async ({ query }) => {
    const schools = await searchSchools(query);
    return { count: schools.length, schools: schools.slice(0, 25) };
  })
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`webuntis-mcp ${VERSION} running (stdio)`);
