// Shared data helpers for the MCP server and notify.js:
// calendar dates in the school's time zone, and the timetable read + formatting.

import { WebUntisError, localTime } from "./webuntis.js";

// ---------- dates (calendar dates as YYYY-MM-DD, no time-of-day maths) ----------

/** Time zone for "today". WEBUNTIS_TZ (e.g. Europe/Berlin) wins; else the computer's own zone. */
export function schoolTz() {
  return process.env.WEBUNTIS_TZ || undefined;
}

/** Date + hour in the school time zone. Needed in the cloud, where the machine runs in UTC. */
export function nowIn(tz = schoolTz(), when = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(f.formatToParts(when).map((x) => [x.type, x.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, hour: Number(parts.hour) };
}

export function today(tz = schoolTz()) {
  return nowIn(tz).date;
}

export function addDays(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function daysBetween(a, b) {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

// ---------- formatting ----------

/**
 * Readable teacher name. Many schools store the gender in the last name: "Doe (m)" -> "Herr Doe",
 * "Roe (w)" -> "Frau Roe". Without a marker: "First Last", else the short code.
 */
export function teacherName(t) {
  if (!t) return "";
  const last = String(t.lastName || "").trim();
  const first = String(t.firstName || "").trim();
  const mk = /\s*\((m|w|f|d)\)\s*$/i.exec(last);
  if (mk) {
    const bare = last.slice(0, mk.index).trim();
    const title = { m: "Herr", w: "Frau", f: "Frau" }[mk[1].toLowerCase()];
    return [title, first, bare].filter(Boolean).join(" ");
  }
  return [first, last].filter(Boolean).join(" ") || t.name || "";
}

export function names(map, ids, field = "name") {
  return (ids || []).map((id) => map.get(id)?.[field] ?? (id ? `#${id}` : "-"));
}

export function formatPeriod(p, m) {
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
  const teacherFull = (p.elements || [])
    .filter((e) => e.type === "TEACHER" && e.id)
    .map((e) => {
      return teacherName(m.teachers.get(e.id)) || `#${e.id}`;
    });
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
    teacher_full: teacherFull.join(", "),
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

export async function fetchTimetable(c, start, end, studentId) {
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

