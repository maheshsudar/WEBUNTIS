// WebUntis mobile-API client (read only).
// Pure Node >= 18: built-in fetch + crypto, no native modules -> same on macOS and Windows.
// Login = user name + one-time code (TOTP) made from the app secret ("key" of the QR-code login).

import crypto from "node:crypto";

const SCHOOL_SEARCH_URL = "https://mobile.webuntis.com/ms/schoolquery2";
const MASTER_TTL_MS = 60 * 60 * 1000; // cache master data (subjects, teachers ...) for 1 h

export class WebUntisError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

const ERROR_HINTS = {
  "-8998": "Login failed. Check user name and key - and that the computer clock is correct (the code is time based).",
  "-8504": "Wrong user name or key. The user name must be exactly as in WebUntis, the key is the one from 'Access via mobile app'.",
  "-8509": "No right: this account is not allowed to see this data.",
  "-8508": "Not found.",
  "-8520": "Not authenticated.",
};

// ---------- small helpers ----------

export function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = String(input).toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new WebUntisError(`The key contains an invalid character "${ch}". It must be the base32 key from the WebUntis QR code.`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totp(secret, timeMs = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 1000 / 30)));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0");
}

/** WebUntis sends local school time with a misleading "Z". Keep wall-clock time, never convert. */
export function localTime(s) {
  return typeof s === "string" ? s.replace(/Z$/, "") : s;
}

export function normaliseServer(server) {
  if (!server) return server;
  let s = String(server).trim();
  s = s.replace(/^[a-z]+:\/\//i, ""); // drop https://
  s = s.split(/[/?#]/)[0]; // drop path / query
  return s.toLowerCase();
}

/** Parse the link behind the WebUntis QR code: untis://setschool?url=..&school=..&user=..&key=.. */
export function parseQrLink(link) {
  const u = new URL(String(link).trim());
  const p = u.searchParams;
  const out = {
    server: normaliseServer(p.get("url")),
    school: p.get("school"),
    user: p.get("user"),
    key: p.get("key"),
  };
  if (!out.school || !out.user || !out.key) {
    throw new WebUntisError("The QR link must contain school, user and key.");
  }
  return out;
}

/** Read the settings from environment variables. */
/** Trim, and drop surrounding quotes that some settings screens keep literally ("Doe J" -> Doe J). */
function clean(v) {
  if (v == null) return v;
  let s = String(v).trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) s = s.slice(1, -1).trim();
  return s || undefined;
}

export function configFromEnv(env = process.env) {
  let cfg = {
    server: clean(env.WEBUNTIS_SERVER),
    school: clean(env.WEBUNTIS_SCHOOL),
    user: clean(env.WEBUNTIS_USER),
    key: clean(env.WEBUNTIS_KEY || env.WEBUNTIS_SECRET),
  };
  if (env.WEBUNTIS_QR) cfg = { ...parseQrLink(clean(env.WEBUNTIS_QR)), ...Object.fromEntries(Object.entries(cfg).filter(([, v]) => v)) };
  return cfg;
}

// ---------- school search (no login needed) ----------

export async function searchSchools(search, timeoutMs = 20000) {
  const res = await fetch(SCHOOL_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // a pure number is a school number -> exact lookup by "schoolid"; anything else is a text search
    body: JSON.stringify({
      id: "1",
      method: "searchSchool",
      params: [/^\d+$/.test(String(search).trim()) ? { schoolid: Number(String(search).trim()) } : { search: String(search) }],
      jsonrpc: "2.0",
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const js = await res.json();
  if (js.error) {
    // -6003 = too many results
    if (js.error.code === -6003) throw new WebUntisError("Too many schools match - type more of the name.", js.error.code);
    throw new WebUntisError(js.error.message || "School search failed", js.error.code);
  }
  return (js.result?.schools || []).map((s) => ({
    name: s.displayName,
    address: s.address,
    loginName: s.loginName,
    schoolNumber: s.schoolId,
    server: s.server,
  }));
}

/** Find the server and login name for a school given as login name or school number. */
export async function resolveSchool(school) {
  const wanted = String(school).trim().toLowerCase();
  const hits = await searchSchools(school);
  const hit = hits.find((s) => String(s.loginName).toLowerCase() === wanted || String(s.schoolNumber) === wanted);
  if (!hit) {
    const list = hits.slice(0, 10).map((s) => `${s.name} (${s.loginName}, ${s.schoolNumber})`).join("; ");
    throw new WebUntisError(`School "${school}" not found exactly.${list ? " Close matches: " + list : ""}`);
  }
  return hit;
}

// ---------- the client ----------

export class WebUntisClient {
  constructor({ server, school, user, key, timeoutMs = 20000 }) {
    if (!school || !user || !key) {
      throw new WebUntisError(
        "Missing settings. Set WEBUNTIS_SCHOOL, WEBUNTIS_USER and WEBUNTIS_KEY (or WEBUNTIS_QR). Run `node setup.js` to do it for you."
      );
    }
    base32Decode(key); // fail early on a bad key
    this.server = normaliseServer(server);
    this.school = String(school).trim();
    this.user = String(user);
    this.key = String(key).replace(/\s/g, "");
    this.timeoutMs = timeoutMs;
    this._master = null;
    this._masterAt = 0;
  }

  async _ensureServer() {
    if (this.server) return;
    const hit = await resolveSchool(this.school);
    this.server = hit.server;
    this.school = hit.loginName;
  }

  async call(method, params = {}) {
    await this._ensureServer();
    const body = {
      id: String(Date.now()),
      method,
      params: [{ ...params, auth: { clientTime: Date.now(), user: this.user, otp: totp(this.key) } }],
      jsonrpc: "2.0",
    };
    const qs = new URLSearchParams({ m: method, school: this.school, v: "i2.2" });
    const url = `https://${this.server}/WebUntis/jsonrpc_intern.do?${qs}`;
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "webuntis-mcp" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new WebUntisError(`Cannot reach ${this.server}: ${e.cause?.code || e.message}`);
    }
    const text = await res.text();
    let js;
    try {
      js = JSON.parse(text);
    } catch {
      throw new WebUntisError(`Unexpected answer from ${this.server} (HTTP ${res.status}). Check WEBUNTIS_SERVER / WEBUNTIS_SCHOOL.`);
    }
    if (js.error) {
      const hint = ERROR_HINTS[String(js.error.code)];
      throw new WebUntisError(`${method}: ${js.error.message} (code ${js.error.code})${hint ? " - " + hint : ""}`, js.error.code);
    }
    return js.result;
  }

  /** userData + masterData, cached for one hour. */
  async userAndMaster(force = false) {
    if (!force && this._master && Date.now() - this._masterAt < MASTER_TTL_MS) return this._master;
    const r = await this.call("getUserData2017", {});
    const md = r.masterData || {};
    const byId = (list) => new Map((list || []).map((x) => [x.id, x]));
    this._master = {
      userData: r.userData || {},
      settings: r.settings || {},
      masterData: md,
      subjects: byId(md.subjects),
      teachers: byId(md.teachers),
      rooms: byId(md.rooms),
      klassen: byId(md.klassen),
      departments: byId(md.departments),
    };
    this._masterAt = Date.now();
    return this._master;
  }

  /**
   * Which timetable to read. Default = the account's own element.
   * Parent accounts (NOT TESTED): if the account lists children, use the one asked for, or the only one.
   */
  async target(elementId, elementType) {
    const { userData } = await this.userAndMaster();
    if (elementId) return { id: Number(elementId), type: elementType || "STUDENT" };
    const children = userData.children || [];
    if (userData.elemType && userData.elemType !== "LEGAL_GUARDIAN" && userData.elemId) {
      return { id: userData.elemId, type: userData.elemType };
    }
    if (children.length === 1) return { id: children[0].id, type: "STUDENT" };
    if (children.length > 1) {
      const list = children.map((c) => `${c.id} = ${c.displayName}`).join(", ");
      throw new WebUntisError(`This account has several children. Pass student_id. Children: ${list}`);
    }
    return { id: userData.elemId, type: userData.elemType || "STUDENT" };
  }
}
