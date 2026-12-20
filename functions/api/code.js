// The Packed Rabbit: is this member code one we issued, and how many phones or computers already opened it?
// Owner, 30 Nov 2026: "I don't want the codes being duplicated at all." The code's check letters alone can be
// worked out from the public app, so a code now counts only if it is in the registry, written when the code is
// issued (the unlock after paying, the Hub assistant's emailed codes, gift codes and tester codes).
//
// The app sends the code and a random number it made once on that phone or computer. The registry keeps only a
// hash of the code (codes/<first 32 hex of its SHA-256>), what kind of code it is, when it was issued, and hashes
// of the device numbers that opened it, at most three. Nothing about a move, a person or the device itself.
// A code from a membership paid on this website also keeps that membership's reference number (sub_...), and, once
// Stripe says the membership has ended, when it ended (stripe-events.js); then this answers "ended" and the app
// turns read only, with everything still there to look at and search (owner, 19 Dec 2026).
//
// POST /api/code  {code, device}            -> {ok:true, kind} or {ok:false, why, ...}
// POST /api/code  {code, device, check:1}   -> the app's daily look: is the membership still going? It never adds a
//                                             device (owner, 19 Dec 2026).
// POST /api/code  {code, device, claim:1}   -> the same, but an older code that this device already had open before
//                                             30 Nov 2026 is written into the registry the first time it is claimed.
//                                             Claims close on 31 Dec 2026 (CLAIMS_UNTIL).
const CLAIMS_UNTIL = Date.UTC(2026, 11, 31, 23, 59, 59);
const MAX_DEVICES = 3, TRIES_PER_HOUR = 30;
const reply = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" } });
const norm = s => String(s || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}
// The app's own check letters, so a typo is caught before anything is looked up.
const A = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
function sumOk(c) {
  const body = c.slice(0, 10); let n = 0;
  for (let i = 0; i < body.length; i++) n = (n * 131 + body.charCodeAt(i) * 7919) % 1679616;
  let out = "", v = n; for (let i = 0; i < 4; i++) { out = A[v % 36] + out; v = Math.floor(v / 36); }
  return out === c.slice(10);
}
export const codePath = async c => "codes/" + (await sha(norm(c))).slice(0, 32);

export async function onRequestPost({ request, env }) {
  const db = env.HUB;
  if (!db) return reply({ ok: false, why: "We can't check codes right now. Try again in a minute." }, 503);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, why: "Something went wrong sending the code. Try again." }, 400); }
  const code = norm(b.code), dev = String(b.device || "");
  if (!/^MP[0-9A-Z]{12}$/.test(code) || !sumOk(code)) return reply({ ok: false, typo: true, why: "That code doesn't look right. It starts with MP and has 14 letters and numbers; check it against your email." }, 400);
  if (!/^[A-Za-z0-9-]{16,80}$/.test(dev)) return reply({ ok: false, why: "Something went wrong on this phone. Close the app, open it again, and try once more." }, 400);

  // Slow down guessing: at most TRIES_PER_HOUR checks an hour from one place.
  const ip = request.headers.get("cf-connecting-ip") || "?", hour = Math.floor(Date.now() / 3600000);
  const tk = "codetries/" + (await sha(ip + "|" + hour)).slice(0, 24);
  const seen = await db.prepare("SELECT data FROM docs WHERE path = ?").bind(tk).first("data");
  const n = seen ? (JSON.parse(seen).n || 0) : 0;
  if (n >= TRIES_PER_HOUR) return reply({ ok: false, why: "Too many tries from here. Wait an hour, or write to hello@packedrabbit.com." }, 429);
  await db.prepare("INSERT INTO docs (path, coll, data, updated) VALUES (?, 'codetries', ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated").bind(tk, JSON.stringify({ n: n + 1 }), Date.now()).run();

  const path = await codePath(code), now = Date.now();
  const dh = (await sha("device|" + dev)).slice(0, 24);
  let row = await db.prepare("SELECT data FROM docs WHERE path = ?").bind(path).first("data");
  if (!row && b.claim && now <= CLAIMS_UNTIL) {
    // An older code this device already had open: written in once, with this device as its first.
    await db.prepare("INSERT OR IGNORE INTO docs (path, coll, data, updated) VALUES (?, 'codes', ?, ?)").bind(path, JSON.stringify({ kind: "older", at: now, claimed: now, devices: [] }), now).run();
    row = await db.prepare("SELECT data FROM docs WHERE path = ?").bind(path).first("data");
  }
  if (!row) return reply({ ok: false, unknown: true, why: "We don't have that code. Check it against your email, or write to hello@packedrabbit.com and we'll sort it out." }, 404);
  const c = JSON.parse(row);
  if (c.ended) return reply({ ok: false, ended: true, why: "This membership has ended. Everything you entered stays on this phone to look at and search." }, 410);
  const devs = Array.isArray(c.devices) ? c.devices : [], max = c.max || MAX_DEVICES;
  if (devs.includes(dh)) return reply({ ok: true, kind: c.kind || "member" });
  // the app's daily look (owner, 19 Dec 2026) asks only whether the membership is still going: it never takes a device's place
  if (b.check) return reply({ ok: true, kind: c.kind || "member", checked: true });
  if (devs.length >= max) return reply({ ok: false, full: true, why: "This code is already open on " + max + " phones or computers, as many as one membership covers. If one of them was replaced, write to hello@packedrabbit.com." }, 409);
  devs.push(dh); c.devices = devs; c.last = now;
  await db.prepare("UPDATE docs SET data = ?, updated = ? WHERE path = ?").bind(JSON.stringify(c), now, path).run();
  return reply({ ok: true, kind: c.kind || "member" });
}
export const onRequestGet = () => reply({ ok: false, why: "Send the code with POST." }, 405);
