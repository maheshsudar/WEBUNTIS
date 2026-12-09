// Webhook delivery: Google Chat cards (cardsV2) or plain JSON.
// The webhook URL is a secret (key + token): it is never printed and never put into error messages.

const TIMEOUT_MS = 15000;
const RED = "#d93025";
const ORANGE = "#e37400";
const BLUE = "#1a73e8";
const GREY = "#80868b";
const GREEN = "#188038";

export function webhookFormat(url, env = process.env) {
  const f = (env.WEBUNTIS_WEBHOOK_FORMAT || "").trim().toLowerCase();
  if (f) {
    if (!["googlechat", "json"].includes(f)) throw new Error(`WEBUNTIS_WEBHOOK_FORMAT must be googlechat or json (got "${f}")`);
    return f;
  }
  return /(^|\.)chat\.googleapis\.com$/i.test(safeHost(url)) ? "googlechat" : "json";
}

function safeHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** For logs: only the host, never the path / key / token. */
export function describeWebhook(url) {
  return safeHost(url) || "(invalid URL)";
}

export async function postWebhook(url, payload) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    // e.message of fetch can contain the URL - report only the cause code
    throw new Error(`webhook not reachable (${e?.cause?.code || e?.name || "network error"}) at ${describeWebhook(url)}`);
  }
  if (!res.ok) {
    let detail = "";
    try {
      const js = await res.json();
      detail = js?.error?.message ? `: ${String(js.error.message).slice(0, 200)}` : "";
    } catch {}
    throw new Error(`webhook answered HTTP ${res.status}${detail}`);
  }
}

// ---------- helpers ----------

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const color = (c, html) => `<font color="${c}">${html}</font>`;
const toMin = (t) => {
  const [h, m] = String(t).split(":").map(Number);
  return h * 60 + m;
};

export function dayLabel(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
}
function longDay(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

/** "3.–4." from the school's time grid (period numbers), or "" if unknown. */
export function periodLabel(timeGrid, date, start, end) {
  const wd = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][new Date(`${date}T12:00:00Z`).getUTCDay()];
  const units = timeGrid?.days?.find((d) => d.day === wd)?.units || [];
  const a = units.findIndex((u) => String(u.startTime).replace("T", "") === start);
  const b = units.findIndex((u) => String(u.endTime).replace("T", "") === end);
  if (a < 0) return "";
  return b > a ? `${a + 1}.–${b + 1}.` : `${a + 1}.`;
}

/**
 * Merge back-to-back periods into one row (double lessons) when everything but the time is the same.
 * Overlapping entries (e.g. an added event on top of cancelled lessons) stay separate.
 */
export function mergeRows(lessons) {
  const sorted = [...lessons].sort((a, b) => a.start.localeCompare(b.start) || Number(b.cancelled) - Number(a.cancelled));
  const sig = (l) => JSON.stringify([l.subject, l.teacher, l.room, l.cancelled, l.changed, l.exam, l.text, l.changes]);
  const rows = [];
  for (const l of sorted) {
    const prev = [...rows].reverse().find((r) => r.end === l.start && sig(r) === sig(l));
    if (prev) prev.end = l.end;
    else rows.push({ ...l });
  }
  return rows.sort((a, b) => a.start.localeCompare(b.start) || Number(b.cancelled) - Number(a.cancelled));
}

/** Gaps of 40+ minutes between held lessons = free periods. */
export function freeGaps(rows) {
  const held = rows.filter((r) => !r.cancelled).sort((a, b) => a.start.localeCompare(b.start));
  const gaps = [];
  let lastEnd = null;
  for (const r of held) {
    if (lastEnd && toMin(r.start) - toMin(lastEnd) >= 40) gaps.push({ start: lastEnd, end: r.start });
    if (!lastEnd || toMin(r.end) > toMin(lastEnd)) lastEnd = r.end;
  }
  return gaps;
}

const icon = (knownIcon) => ({ knownIcon });
const textRow = (top, html, bottom, ic) => ({
  decoratedText: { ...(top ? { topLabel: top } : {}), text: html, ...(bottom ? { bottomLabel: bottom } : {}), ...(ic ? { startIcon: icon(ic) } : {}), wrapText: true },
});
const divider = { divider: {} };
function openButton(ctx) {
  if (!ctx.server) return null;
  const url = `https://${ctx.server}/WebUntis/?school=${encodeURIComponent(ctx.school || "")}`;
  return { buttonList: { buttons: [{ text: "Open WebUntis", onClick: { openLink: { url } } }] } };
}
function footer(ctx) {
  return { textParagraph: { text: color(GREY, `Checked ${esc(ctx.checkedAt)} · times are school time · text from school staff is shown as written`) } };
}

function lessonRow(l, ctx, date) {
  const subject = l.subject || l.text || "(no subject)";
  const extraText = l.subject ? l.text : "";
  const badges = [];
  if (l.cancelled) badges.push(color(RED, "<b>cancelled</b>"));
  else if (l.changed) badges.push(color(ORANGE, "<b>changed</b>"));
  if (l.exam) badges.push(color(BLUE, `<b>exam</b> ${esc(l.exam)}`));
  let html = `${l.cancelled ? `<s>${esc(subject)}</s>` : `<b>${esc(subject)}</b>`}${badges.length ? "  " + badges.join("  ") : ""}`;
  for (const c of l.changes || []) html += `<br>${color(ORANGE, `${esc(c.type)}: ${esc(c.from)} → <b>${esc(c.to)}</b>`)}`;
  if (extraText) html += `<br><i>${esc(extraText)}</i>`;
  const per = periodLabel(ctx.timeGrid, date, l.start, l.end);
  const top = `${per ? per + " period · " : ""}${l.start} – ${l.end}`;
  const who = l.teacher_full && l.teacher_full !== l.teacher ? `${l.teacher_full} (${l.teacher})` : l.teacher;
  const bottom = [who ? `👤 ${who}` : "", l.room ? `🚪 ${l.room}` : ""].filter(Boolean).join("   ");
  return textRow(top, html, bottom, l.exam && !l.cancelled ? "STAR" : "CLOCK"); // every row gets an icon, so rows line up
}

// ---------- plan message ----------

/**
 * ctx  = { user, className, server, school, timeGrid, checkedAt }
 * plan = { date, label, lessons:[{start,end,subject,teacher,teacher_full,room,cancelled,changed,changes,exam,text}] }
 * extra = { homeworkDue:[view], examsSoon:[view], messages:[view] }
 */
export function planMessage(format, ctx, plan, extra = {}) {
  const rows = mergeRows(plan.lessons);
  const cancelled = plan.lessons.filter((l) => l.cancelled).length;
  const changed = plan.lessons.filter((l) => l.changed && !l.cancelled).length;
  const examRows = rows.filter((l) => l.exam);
  const held = rows.filter((r) => !r.cancelled);
  const span = held.length ? `${held[0].start} – ${held.reduce((m, r) => (toMin(r.end) > toMin(m) ? r.end : m), held[0].end)}` : "no lessons held";
  const facts = [`${plan.lessons.length} lessons`, cancelled ? `${cancelled} cancelled` : "", changed ? `${changed} changed` : ""].filter(Boolean).join(" · ");
  const title = `${dayLabel(plan.date)} · ${plan.label}`;
  const summary = `📚 ${plan.label} (${dayLabel(plan.date)}): ${span} · ${facts}${examRows.length ? " · exam" : ""}`;

  if (format === "json") {
    return { type: "plan", user: ctx.user, class: ctx.className, date: plan.date, label: plan.label, summary, lessons: rows, ...extra };
  }

  // overview
  const overview = [
    textRow("School day", `<b>${esc(span)}</b>`, longDay(plan.date), "CLOCK"),
    textRow(
      "Lessons",
      [
        `${plan.lessons.length} lessons`,
        cancelled ? color(RED, `<b>${cancelled} cancelled</b>`) : "",
        changed ? color(ORANGE, `<b>${changed} changed</b>`) : "",
        !cancelled && !changed ? color(GREEN, "no changes") : "",
      ]
        .filter(Boolean)
        .join(" · "),
      null,
      "DESCRIPTION"
    ),
  ];
  for (const e of examRows) overview.push(textRow("Exam", color(BLUE, `<b>${esc(e.subject)}</b> – ${esc(e.exam)}`), `${e.start} – ${e.end}`, "STAR"));

  // lessons + free periods, in time order
  const gaps = freeGaps(rows).map((g) => ({ ...g, free: true }));
  const timeline = [...rows, ...gaps].sort((a, b) => a.start.localeCompare(b.start) || Number(!!a.free) - Number(!!b.free));
  const lessonWidgets = timeline.map((l) => (l.free ? textRow(`${l.start} – ${l.end}`, color(GREY, "<i>free period</i>")) : lessonRow(l, ctx, plan.date)));

  const sections = [
    { header: "Overview", widgets: overview },
    { header: "Lessons", widgets: lessonWidgets },
  ];
  if (extra.homeworkDue?.length) {
    sections.push({
      header: `Homework due ${plan.label.toLowerCase()} (${extra.homeworkDue.length})`,
      collapsible: extra.homeworkDue.length > 2,
      uncollapsibleWidgetsCount: 2,
      widgets: extra.homeworkDue.map((h) => textRow(`given ${dayLabel(h.given)}`, `<b>${esc(h.subject)}</b><br>${esc(h.text)}${h.remark ? `<br><i>${esc(h.remark)}</i>` : ""}`, null, "BOOKMARK")),
    });
  }
  const soon = (extra.examsSoon || []).filter((e) => e.date !== plan.date);
  if (soon.length) {
    sections.push({
      header: `Exams in the next 7 days (${soon.length})`,
      collapsible: soon.length > 2,
      uncollapsibleWidgetsCount: 2,
      widgets: soon.map((e) =>
        textRow(`${dayLabel(e.date)} · ${e.start} – ${e.end}`, `<b>${esc(e.subject)}</b> – ${esc(e.type)}${e.name && e.name !== e.type ? ": " + esc(e.name) : ""}${e.text ? `<br><i>${esc(e.text)}</i>` : ""}`, e.rooms ? `🚪 ${e.rooms}` : null, "STAR")
      ),
    });
  }
  if (extra.messages?.length) {
    sections.push({
      header: "School messages",
      widgets: extra.messages.map((x) => textRow(null, `<b>${esc(x.subject)}</b><br>${esc(x.text)}`, null, "EMAIL")),
    });
  }
  const tail = [footer(ctx)];
  const btn = openButton(ctx);
  if (btn) tail.unshift(btn);
  sections.push({ widgets: tail });

  return {
    text: summary,
    cardsV2: [
      {
        cardId: `plan-${plan.date}`,
        card: {
          header: { title: `📚 ${title}`, subtitle: [ctx.user, ctx.className ? `Class ${ctx.className}` : ""].filter(Boolean).join(" · ") },
          sections,
        },
      },
    ],
  };
}

// ---------- changes message ----------

const KINDS = [
  ["lesson", "Timetable", "CLOCK"],
  ["exam", "Exams", "STAR"],
  ["homework", "Homework", "BOOKMARK"],
  ["message", "School messages", "EMAIL"],
  ["absence", "Absences", "PERSON"],
];

function changeRow(it, tag, ctx) {
  const v = it.view;
  const badge = tag === "NEW" ? color(GREEN, "<b>NEW</b>") : color(ORANGE, "<b>CHANGED</b>");
  switch (it.kind) {
    case "lesson": {
      const what = [];
      if (v.cancelled) what.push(color(RED, "<b>cancelled</b>"));
      if (v.exam) what.push(color(BLUE, `<b>exam</b> ${esc(v.exam.type)}${v.exam.name ? " – " + esc(v.exam.name) : ""}`));
      if (!v.cancelled && !v.exam && !(v.changes || []).length) what.push(color(ORANGE, "<b>changed</b>"));
      let html = `${badge}  ${v.cancelled ? `<s>${esc(v.subject)}</s>` : `<b>${esc(v.subject)}</b>`}  ${what.join("  ")}`;
      for (const c of v.changes || []) html += `<br>${color(ORANGE, `${esc(c.type)}: ${esc(c.from)} → <b>${esc(c.to)}</b>`)}`;
      if (v.text) html += `<br><i>${esc(v.text)}</i>`;
      const per = periodLabel(ctx.timeGrid, v.date, v.start, v.end);
      const who = v.teacher_full && v.teacher_full !== v.teacher ? `${v.teacher_full} (${v.teacher})` : v.teacher;
      return textRow(`${dayLabel(v.date)} · ${per ? per + " period · " : ""}${v.start} – ${v.end}`, html, [who ? `👤 ${who}` : "", v.room ? `🚪 ${v.room}` : ""].filter(Boolean).join("   "));
    }
    case "exam":
      return textRow(
        `${dayLabel(v.date)} · ${v.start} – ${v.end}`,
        `${badge}  <b>${esc(v.subject)}</b> – ${esc(v.type)}${v.name && v.name !== v.type ? ": " + esc(v.name) : ""}${v.text ? `<br><i>${esc(v.text)}</i>` : ""}`,
        v.rooms ? `🚪 ${v.rooms}` : null
      );
    case "homework":
      return textRow(
        `due ${dayLabel(v.due)} · given ${dayLabel(v.given)}`,
        `${badge}  <b>${esc(v.subject)}</b><br>${esc(v.text)}${v.remark ? `<br><i>${esc(v.remark)}</i>` : ""}`,
        v.attachments?.length ? `📎 ${v.attachments.length} attachment(s)` : null
      );
    case "message":
      return textRow(dayLabel(v.date), `${badge}  <b>${esc(v.subject)}</b><br>${esc(v.text)}`);
    case "absence":
      return textRow(
        `${dayLabel(v.date)} · ${v.start} – ${v.end}`,
        `${badge}  ${esc(v.reason)}${v.text ? " – " + esc(v.text) : ""}  ${v.excused ? color(GREEN, "excused") : color(RED, "<b>not excused</b>")}`
      );
    default:
      return textRow(tag, esc(it.key));
  }
}

/** ctx = { user, className, server, school, timeGrid, checkedAt } */
export function changesMessage(format, ctx, fresh, changed) {
  const counts = [fresh.length ? `${fresh.length} new` : "", changed.length ? `${changed.length} changed` : ""].filter(Boolean).join(", ");
  const kinds = [...new Set([...fresh, ...changed].map((i) => KINDS.find((k) => k[0] === i.kind)?.[1] || i.kind))].join(", ");
  const summary = `🔔 School update: ${counts} (${kinds})`;
  if (format === "json") {
    const strip = (list, tag) => list.map(({ key, kind, view }) => ({ status: tag, key, kind, ...view }));
    return { type: "changes", user: ctx.user, class: ctx.className, summary, items: [...strip(fresh, "new"), ...strip(changed, "changed")] };
  }
  const all = [...fresh.map((i) => [i, "NEW"]), ...changed.map((i) => [i, "CHANGED"])];
  const sections = [];
  for (const [kind, title, ic] of KINDS) {
    const rows = all.filter(([i]) => i.kind === kind);
    if (!rows.length) continue;
    sections.push({
      header: `${title} (${rows.length})`,
      collapsible: rows.length > 3,
      uncollapsibleWidgetsCount: 3,
      widgets: rows.map(([i, tag]) => {
        const w = changeRow(i, tag, ctx);
        w.decoratedText.startIcon = icon(ic);
        return w;
      }),
    });
  }
  const tail = [footer(ctx)];
  const btn = openButton(ctx);
  if (btn) tail.unshift(btn);
  sections.push({ widgets: tail });
  return {
    text: summary,
    cardsV2: [
      {
        cardId: "changes",
        card: {
          header: { title: `🔔 School update · ${counts}`, subtitle: [ctx.user, ctx.className ? `Class ${ctx.className}` : ""].filter(Boolean).join(" · ") },
          sections,
        },
      },
    ],
  };
}
