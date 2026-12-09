// "What is new since the last check" - used by notify.js.
// The state keeps only keys, short hashes and dates. No teacher text, no homework text, no names,
// so the state file can be stored (even committed to a private repo) without school content in it.

import crypto from "node:crypto";
import { localTime } from "./webuntis.js";
import { addDays, daysBetween, fetchTimetable, names } from "./data.js";

export const STATE_VERSION = 1;
const KEEP_DAYS = 60; // forget items whose date is older than this

const hash = (obj) => crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 16);

/** A lesson is only tracked when it is special. Regular lessons appearing when the week window moves are not news. */
function isSpecial(l) {
  return l.cancelled || l.changed || !!l.exam || !!(l.lesson_text || l.substitution_text || l.info);
}

/**
 * Read everything once and turn it into trackable items { key, kind, date, hash, view }.
 * Throws if a read fails - the caller must then NOT save the state.
 */
export async function collect(client, today) {
  const m = await client.userAndMaster(true);
  const t = await client.target();
  const items = [];

  // 1) timetable: today .. +13 days (the school may show less - see visible_range)
  const tt = await fetchTimetable(client, today, addDays(today, 13));
  for (const l of tt.lessons) {
    if (!isSpecial(l)) continue;
    const view = {
      date: l.date,
      start: l.start,
      end: l.end,
      subject: l.subject_long || l.subject || "(no subject)",
      teacher: l.teacher,
      teacher_full: l.teacher_full,
      room: l.room,
      cancelled: l.cancelled,
      changes: l.changes,
      exam: l.exam,
      text: [...new Set([l.substitution_text, l.lesson_text, l.info].filter(Boolean))].join(" | "),
    };
    // teacher_full is only a display name (derived from the teacher code) - leave it out of the hash
    const { teacher_full, ...hashed } = view;
    items.push({ key: `L:${l.period_id}`, kind: "lesson", date: l.date, hash: hash({ ...hashed, status: [...l.status].sort() }), view });
  }

  // 2) exams: yesterday .. +90 days
  const ex = await client.call("getExams2017", { id: t.id, type: t.type, startDate: addDays(today, -1), endDate: addDays(today, 90) });
  for (const e of ex.exams || []) {
    const view = {
      date: localTime(e.startDateTime).slice(0, 10),
      start: localTime(e.startDateTime).slice(11, 16),
      end: localTime(e.endDateTime).slice(11, 16),
      type: e.examType,
      name: e.name,
      text: e.text || "",
      subject: m.subjects.get(e.subjectId)?.longName || names(m.subjects, [e.subjectId])[0],
      rooms: names(m.rooms, e.roomIds).join(", "),
    };
    items.push({ key: `E:${e.id}`, kind: "exam", date: view.date, hash: hash(view), view });
  }

  // 3) homework: -7 .. +30 days. The "completed" tick is left out on purpose: ticking it off is not news.
  const hw = await client.call("getHomeWork2017", { id: t.id, type: t.type, startDate: addDays(today, -7), endDate: addDays(today, 30) });
  const lessonsById = hw.lessonsById || {};
  for (const h of hw.homeWorks || []) {
    const l = lessonsById[h.lessonId] || {};
    const view = {
      given: h.startDate,
      due: h.endDate,
      subject: m.subjects.get(l.subjectId)?.longName || names(m.subjects, [l.subjectId])[0],
      text: h.text || "",
      remark: h.remark || "",
      attachments: (h.attachments || []).map((a) => a.name || "attachment"),
    };
    items.push({ key: `H:${h.id}`, kind: "homework", date: view.due, hash: hash(view), view });
  }

  // 4) messages of the day (today)
  const md = await client.call("getMessagesOfDay2017", { date: today });
  for (const x of md.messages || []) {
    const view = { date: today, subject: x.subject || "", text: x.text || "" };
    const h = hash(view);
    items.push({ key: `M:${x.id ?? h}`, kind: "message", date: today, hash: h, view });
  }

  // 5) absences: last 60 days (new entries, or e.g. "now excused")
  try {
    const ab = await client.call("getStudentAbsences2017", {
      startDate: addDays(today, -60),
      endDate: today,
      includeExcused: true,
      includeUnExcused: true,
    });
    for (const a of ab.absences || []) {
      const view = {
        date: localTime(a.startDateTime).slice(0, 10),
        start: localTime(a.startDateTime).slice(11, 16),
        end: localTime(a.endDateTime).slice(11, 16),
        reason: a.absenceReason || "",
        text: a.text || "",
        excused: !!a.excused,
      };
      items.push({ key: `A:${a.id}`, kind: "absence", date: view.date, hash: hash(view), view });
    }
  } catch (e) {
    // some accounts may not see absences ("no right") - skip, do not fail the whole run
    if (e?.code !== -8509) throw e;
  }

  // most common class on the lessons (student accounts often have no class in userData)
  const classCount = {};
  for (const l of tt.lessons) for (const k of String(l.class || "").split(", ").filter(Boolean)) classCount[k] = (classCount[k] || 0) + 1;
  const className = Object.entries(classCount).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  return {
    items,
    lessons: tt.lessons,
    visible_range: tt.visible_range,
    timetable_warning: tt.warning,
    user: m.userData.displayName,
    className,
    timeGrid: m.masterData.timeGrid || null,
    server: client.server,
    school: client.school,
  };
}

/** Compare with the previous state. Returns what is new / changed and the state to save. */
export function diff(prev, current, today) {
  const baseline = !prev || prev.version !== STATE_VERSION || !prev.items;
  const old = baseline ? {} : prev.items;
  const fresh = [];
  const changed = [];
  const next = {};
  for (const it of current.items) {
    next[it.key] = { h: it.hash, d: it.date };
    if (baseline) continue;
    const o = old[it.key];
    if (!o) fresh.push(it);
    else if (o.h !== it.hash) changed.push(it);
  }
  // keep items we did not see this time (e.g. outside the visible week) until they are old,
  // so they are not reported again as "new" when they come back into view
  for (const [k, v] of Object.entries(old)) {
    if (next[k]) continue;
    if (v.d && daysBetween(v.d, today) > KEEP_DAYS) continue;
    next[k] = v;
  }
  return {
    baseline,
    fresh,
    changed,
    state: { version: STATE_VERSION, updated: new Date().toISOString(), items: next },
  };
}
