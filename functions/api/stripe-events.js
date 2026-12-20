// The Packed Rabbit: when a membership paid on this website ends, its member code ends too (owner, 19 Dec 2026:
// "Go back and fix all of it right now"). Stripe calls this address when a membership changes: webhook endpoint
// we_1UoZdIRX2q53QR1lalg9KkIx in the owner's Stripe account, for customer.subscription.updated and .deleted.
//
// Who may call: the address Stripe has carries a private key (?k=), kept only in Stripe and in the hub's secrets
// table (stripe_events_token); anything without it is turned away. If Stripe's signing secret is ever pasted into
// the hub (secrets: stripe_events), every message's signature is checked as well.
//
// What it does: when Stripe says a membership has ended (for a cancel, at the end of the month paid for), the member
// code from that membership's payment is marked ended, so /api/code answers "ended" and the app turns read only, with
// everything still there to look at and search. A membership Stripe marks unpaid ends the code too, and it opens
// again if a payment then comes through. An ended membership (Stripe never restarts one) stays ended; paying again
// starts a new membership with a new code. A message older than the last one used for a code changes nothing.
// The registry gains only the membership's reference number (sub_...) and when it ended; the message isn't kept.
// A note of the last message (its kind, its time and how many codes it changed, no reference numbers) is kept at
// stripe/last, so the hub can see that messages arrive.

const reply = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" } });
const enc = (s) => new TextEncoder().encode(s);
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
function same(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Stripe's signature: "t=<seconds>,v1=<hex HMAC-SHA256 of '<t>.<body>'>", within five minutes
async function signedOk(secret, header, raw) {
  let t = 0; const v1 = [];
  for (const kv of String(header || "").split(",")) {
    const i = kv.indexOf("="); if (i < 0) continue;
    const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
    if (k === "t") t = Number(v); else if (k === "v1") v1.push(v);
  }
  if (!t || !v1.length || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", enc(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(await crypto.subtle.sign("HMAC", key, enc(t + "." + raw)));
  return v1.some((s) => same(s, want));
}
const SUB = /^sub_[A-Za-z0-9]{6,100}$/;
const subOf = (j) => { const s = j && (typeof j.subscription === "string" ? j.subscription : j.subscription && j.subscription.id); return s && SUB.test(s) ? s : ""; };
async function docGet(db, path) { const r = await db.prepare("SELECT data FROM docs WHERE path = ?").bind(path).first("data"); return r ? JSON.parse(r) : null; }
async function docPut(db, path, coll, data) {
  await db.prepare("INSERT INTO docs (path, coll, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated").bind(path, coll, JSON.stringify(data), Date.now()).run();
}
// The codes from this membership's payment: the index written when the code was given (unlock.js), or, for a code
// given before the index existed, found by asking Stripe which membership each paid checkout started (the hub's
// key reads checkouts), and indexed then. Codex review, 19 Dec 2026: every such code is looked at, in batches, before
// the answer; a checkout with no membership is marked so (sub: ""), and if Stripe couldn't be asked about one, the
// answer says "unsure", so the notice is turned back and Stripe sends it again rather than being lost.
async function codesFor(db, sub) {
  const idx = await docGet(db, "subs/" + sub);
  if (idx && Array.isArray(idx.codes) && idx.codes.length) return { paths: idx.codes, unsure: false };
  const key = await db.prepare("SELECT v FROM secrets WHERE k = 'stripe_unlock'").first("v");
  const found = [], seen = new Set();
  let unsure = false;
  for (;;) {
    const { results } = await db.prepare("SELECT path, data FROM docs WHERE coll = 'codes' AND json_extract(data, '$.session') IS NOT NULL AND json_extract(data, '$.sub') IS NULL LIMIT 40").all();
    const batch = (results || []).filter((r) => !seen.has(r.path));
    if (!batch.length) break;
    if (!key) { unsure = true; break; }
    for (const r of batch) {
      seen.add(r.path);
      const c = JSON.parse(r.data);
      let j = null;
      try {
        const res = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(c.session), { headers: { authorization: "Bearer " + key } });
        if (res.ok) j = await res.json();
      } catch (e) { /* counted below */ }
      if (!j) { unsure = true; continue; }
      const s = subOf(j);
      c.sub = s || ""; await docPut(db, r.path, "codes", c);
      if (!s) continue;
      const ix = (await docGet(db, "subs/" + s)) || { codes: [] };
      if (!ix.codes.includes(r.path)) { ix.codes.push(r.path); await docPut(db, "subs/" + s, "subs", ix); }
      if (s === sub) found.push(r.path);
    }
  }
  return { paths: found, unsure };
}

export async function onRequestPost({ request, env }) {
  const db = env.HUB;
  if (!db) return reply({ ok: false, why: "not set up" }, 503);
  const token = await db.prepare("SELECT v FROM secrets WHERE k = 'stripe_events_token'").first("v");
  if (!token) return reply({ ok: false, why: "not set up" }, 503);
  if (!same(new URL(request.url).searchParams.get("k"), token)) return reply({ ok: false }, 401);
  const raw = await request.text();
  const secret = await db.prepare("SELECT v FROM secrets WHERE k = 'stripe_events'").first("v");
  if (secret && !(await signedOk(secret, request.headers.get("stripe-signature"), raw))) return reply({ ok: false, why: "signature" }, 400);
  let ev; try { ev = JSON.parse(raw); } catch (e) { return reply({ ok: false, why: "not JSON" }, 400); }
  const s = ev && ev.data && ev.data.object;
  if (!ev || ev.object !== "event" || ev.livemode !== true || !s || s.object !== "subscription" || !SUB.test(String(s.id || ""))) return reply({ ok: true, skipped: true });
  const at = Number(ev.created) > 0 ? Number(ev.created) * 1000 : Date.now();
  const over = ev.type === "customer.subscription.deleted" || ["canceled", "incomplete_expired"].includes(s.status);
  const unpaid = !over && s.status === "unpaid";
  const paidAgain = !over && ["active", "trialing"].includes(s.status);
  let changed = 0;
  const { paths, unsure } = await codesFor(db, s.id);
  if (!paths.length && unsure) return reply({ ok: false, why: "try again" }, 503);
  for (const path of paths) {
    const c = await docGet(db, path);
    if (!c || (c.stripeAt && at < c.stripeAt)) continue;   // older than a message already used: changes nothing
    let access = false;
    if (over && c.endedBy !== "stripe") { c.ended = Number(s.ended_at) > 0 ? Number(s.ended_at) * 1000 : at; c.endedBy = "stripe"; access = true; }
    else if (unpaid && !c.ended) { c.ended = at; c.endedBy = "stripe-unpaid"; access = true; }
    else if (paidAgain && c.endedBy === "stripe-unpaid") { delete c.ended; delete c.endedBy; access = true; }
    // Codex review, 19 Dec 2026: the newest message's time is kept even when nothing changes, so an older "unpaid"
    // arriving after a newer "active" can't end a paid membership
    c.stripeAt = at;
    await docPut(db, path, "codes", c);
    if (access) changed++;
  }
  await docPut(db, "stripe/last", "stripe", { type: String(ev.type || ""), at: Date.now(), changed });
  return reply({ ok: true, changed });
}
// A plain visit only says whether this is set up (never the key itself).
export async function onRequestGet({ env }) {
  const db = env.HUB;
  const ready = !!(db && (await db.prepare("SELECT v FROM secrets WHERE k = 'stripe_events_token'").first("v")));
  return reply({ ok: false, why: "Stripe sends these with POST.", ready }, 405);
}
