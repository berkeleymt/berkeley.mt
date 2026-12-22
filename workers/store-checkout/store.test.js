// Run: npm test (Node 22+). Uses node:sqlite as a stand-in for D1 and a fake Stripe.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "./src/index.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("./seed.sql", import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    exec() { return /^\s*SELECT/i.test(sql) ? { results: db.prepare(sql).all(...args) } : { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  });
  return {
    raw: db,
    prepare: sql => stmt(sql),
    batch: async stmts => {
      db.exec("BEGIN");
      try { const r = stmts.map(s => s.exec()); db.exec("COMMIT"); return r; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
}

let env, sessions, posts, stripeDown;
beforeEach(() => {
  env = { DB: d1(), STRIPE_API_KEY: "sk_test", ADMIN_PASSWORD: "pw", DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/1/x" };
  sessions = {}; posts = []; stripeDown = false;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === "discord.com") { posts.push(JSON.parse(init.body)); return new Response("{}"); }
    if (stripeDown) return new Response(JSON.stringify({ error: { message: "down" } }), { status: 500 });
    if (init.method === "POST" && u.pathname.endsWith("/expire")) {
      const ss = sessions[u.pathname.split("/").at(-2)];
      if (ss.status === "open") ss.status = "expired";
      return new Response(JSON.stringify(ss), { status: ss.status === "expired" ? 200 : 400 });
    }
    if (init.method === "POST") {
      const id = "cs_" + Object.keys(sessions).length;
      sessions[id] = { id, url: "https://checkout.stripe.com/" + id, status: "open", payment_status: "unpaid", form: new URLSearchParams(init.body) };
      return new Response(JSON.stringify(sessions[id]));
    }
    return new Response(JSON.stringify(sessions[u.pathname.split("/").pop()]));
  };
});

const ORIGIN = "https://berkeley.mt";
const buy = (items, delivery = "ship", origin = ORIGIN) => worker.fetch(new Request("https://w.dev/checkout", {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ items, delivery }),
}), env);
const qty = (p, s) => env.DB.raw.prepare("SELECT qty FROM stock WHERE product = ? AND size = ?").get(p, s).qty;
const pool = s => env.DB.raw.prepare("SELECT free FROM pool WHERE size = ?").get(s).free;
const status = () => env.DB.raw.prepare("SELECT status FROM orders").all().map(r => r.status);
const auth = { authorization: "Basic " + btoa("moor:pw") };
const adminPost = (path, fields, origin = "https://w.dev") => worker.fetch(new Request("https://w.dev" + path, {
  method: "POST", headers: { ...auth, origin }, body: new URLSearchParams(fields),
}), env);
const pay = id => Object.assign(sessions[id], { status: "complete", payment_status: "paid", amount_total: 1400,
  customer_details: { name: "Ann", email: "ann@x.com" }, collected_information: { shipping_details: { name: "Ann", address: { line1: "1 Main", city: "Berkeley", state: "CA", postal_code: "94704", country: "US" } } } });

test("checkout holds stock and opens Stripe", async () => {
  const r = await buy([{ id: "bmt-2024-sky", size: "S", qty: 2 }, { id: "bmt-2024-sky", size: "S", qty: 1 }]);
  assert.equal(r.status, 200);
  assert.match((await r.json()).url, /checkout\.stripe\.com/);
  assert.equal(qty("bmt-2024-sky", "S"), 3);
  assert.equal(pool("S"), 74 - 3);
  assert.equal(sessions.cs_0.form.get("line_items[0][quantity]"), "3");
  assert.match(sessions.cs_0.form.get("success_url"), /\/store\/\?paid=ship$/);
  assert.deepEqual([0, 1, 2].map(i => sessions.cs_0.form.get(`shipping_address_collection[allowed_countries][${i}]`)), ["US", "PR", "GU"]);
  assert.ok(Number(sessions.cs_0.form.get("expires_at")) >= Date.now() / 1000 + 1800);
});

test("two buyers racing for the last units: only one gets them", async () => {
  const rs = await Promise.all([buy([{ id: "bmmt-2023-purple", size: "M", qty: 3 }]), buy([{ id: "bmmt-2023-purple", size: "M", qty: 3 }])]);
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409]);
  const err = await rs.find(r => r.status === 409).json();
  assert.match(err.error, /only 0 left of BmMT 2023 Purple Shirt \(M\)/);
  assert.equal(err.stock["bmmt-2023-purple"].M, 0);
  assert.equal(qty("bmmt-2023-purple", "M"), 0);
  assert.equal(Object.keys(sessions).length, 1);
});

test("mystery shirts sell from every design's stock in that size", async () => {
  assert.equal(pool("2XL"), 13); // aquatic 4 + sky 5 + dark blue 1 + teal 1 + daisy 2
  assert.equal((await buy([{ id: "mystery", size: "2XL", qty: 11 }])).status, 200);
  assert.equal(qty("bmt-2024-sky", "2XL"), 5); // design not chosen until packing
  const r = await buy([{ id: "bmt-2024-sky", size: "2XL", qty: 3 }]);
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /only 2 left/);
  assert.equal((await buy([{ id: "bmt-2024-sky", size: "2XL", qty: 2 }])).status, 200);
  assert.equal((await buy([{ id: "mystery", size: "2XL", qty: 1 }])).status, 409);
});

test("expired checkout returns stock once", async () => {
  await buy([{ id: "bmt-2022-sky", size: "L", qty: 4 }, { id: "tote-bmmt-2026", size: "One size", qty: 2 }]);
  await worker.scheduled({}, env);
  assert.deepEqual(status(), ["held"]);
  sessions.cs_0.status = "expired";
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.deepEqual(status(), ["released"]);
  assert.equal(qty("bmt-2022-sky", "L"), 4);
  assert.equal(qty("tote-bmmt-2026", "One size"), 62);
  assert.equal(pool("L"), 65);
});

test("failed async payment returns stock; pending one keeps it", async () => {
  await buy([{ id: "bmt-2024-sky", size: "L", qty: 1 }]);
  Object.assign(sessions.cs_0, { status: "complete", payment_status: "unpaid", payment_intent: { status: "processing" } });
  await worker.scheduled({}, env);
  assert.deepEqual(status(), ["held"]);
  sessions.cs_0.payment_intent.status = "requires_payment_method";
  await worker.scheduled({}, env);
  assert.deepEqual(status(), ["released"]);
  assert.equal(qty("bmt-2024-sky", "L"), 1);
});

test("Stripe failure returns stock", async () => {
  stripeDown = true;
  assert.equal((await buy([{ id: "bmt-2022-sky", size: "L", qty: 4 }])).status, 502);
  assert.deepEqual(status(), ["released"]);
  assert.equal(qty("bmt-2022-sky", "L"), 4);
});

const sunday = iso => worker.scheduled({ cron: "0 15,16 * * SUN", scheduledTime: Date.parse(iso) }, env);

test("paid order: one Discord post per order, Sunday Discord post, manifest, packing with mystery picks", async () => {
  await buy([{ id: "mystery", size: "S", qty: 1 }, { id: "bmt-2024-sky", size: "S", qty: 1 }]);
  pay("cs_0");
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.deepEqual(status(), ["paid"]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].content, "New store order: 1x Mystery Shirt (S) (any design), 1x BMT 2024 Sky Shirt (S) (shipping): <https://bmt-store-checkout.andrew-js-ku.workers.dev/admin>");
  await sunday("2030-01-06T15:00:00Z"); // 7am PST
  assert.equal(posts.length, 1);
  await sunday("2030-01-06T16:00:00Z"); // 8am PST
  assert.equal(posts.length, 2);
  assert.match(posts[1].content, /^1 store order to ship \(0 new this week\): <https:\/\/.*\/admin>$/);
  assert.ok(posts.every(p => !/Ann|Main|ann@/.test(p.content)));

  const csv = await (await worker.fetch(new Request("https://w.dev/admin/manifest.csv", { headers: auth }), env)).text();
  assert.match(csv, /"Ann","ann@x.com","","ship","1 Main, Berkeley, CA 94704","1x Mystery Shirt \(S\) \(any design\); 1x BMT 2024 Sky Shirt \(S\)","\+1 freebie/);

  const id = env.DB.raw.prepare("SELECT id FROM orders").get().id;
  let r = await adminPost("/admin/pack", { id });
  assert.match(decodeURIComponent(r.headers.get("location")), /Pick a design/);
  r = await adminPost("/admin/pack", { id, pick: "bmmt-2026-aquatic" });
  assert.match(decodeURIComponent(r.headers.get("location")), /marked packed/);
  assert.equal(qty("bmmt-2026-aquatic", "S"), 9);
  assert.equal(pool("S"), 74 - 2);
  await adminPost("/admin/unpack", { id });
  assert.equal(qty("bmmt-2026-aquatic", "S"), 10);
  assert.equal(env.DB.raw.prepare("SELECT packed FROM orders").get().packed, 0);
});

test("Sunday Discord post: 8am in daylight time, new orders flagged, nothing sent once packed", async () => {
  await sunday("2026-06-07T15:00:00Z"); // 8am PDT, no orders
  assert.equal(posts.length, 0);
  await buy([{ id: "bmt-2024-sky", size: "S", qty: 1 }]);
  pay("cs_0");
  await worker.scheduled({}, env);
  const hour = t => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(t));
  let t = Math.ceil(Date.now() / 3600e3) * 3600e3;
  while (hour(t) !== 8) t += 3600e3;
  assert.equal(posts.length, 1);
  await worker.scheduled({ cron: "0 15,16 * * SUN", scheduledTime: t }, env);
  assert.equal(posts.length, 2);
  assert.match(posts[1].content, /^1 store order to ship \(1 new this week\)/);
  await adminPost("/admin/pack", { id: env.DB.raw.prepare("SELECT id FROM orders").get().id });
  await worker.scheduled({ cron: "0 15,16 * * SUN", scheduledTime: t }, env);
  assert.equal(posts.length, 2);
});

test("territory orders keep the country on the address", async () => {
  await buy([{ id: "bmt-2024-sky", size: "S", qty: 1 }]);
  pay("cs_0");
  sessions.cs_0.collected_information.shipping_details.address = { line1: "1 Calle Sol", city: "San Juan", state: "", postal_code: "00901", country: "PR" };
  await worker.scheduled({}, env);
  const page = await (await worker.fetch(new Request("https://w.dev/admin", { headers: auth }), env)).text();
  assert.match(page, /1 Calle Sol, San Juan, 00901, PR/);
  const csv = await (await worker.fetch(new Request("https://w.dev/admin/manifest.csv", { headers: auth }), env)).text();
  assert.match(csv, /"1 Calle Sol, San Juan, 00901, PR"/);
});

test("recount sets shelf count net of open orders", async () => {
  await buy([{ id: "bmt-2022-sky", size: "L", qty: 2 }]);
  const r = await adminPost("/admin/stock", { product: "bmt-2022-sky", size: "L", shelf: "3", was: "4", qty: "2" });
  assert.match(decodeURIComponent(r.headers.get("location")), /Saved/);
  assert.equal(qty("bmt-2022-sky", "L"), 1);
  assert.equal(pool("L"), 65 - 2 - 1);
  const bad = await adminPost("/admin/stock", { product: "bmt-2022-sky", size: "L", shelf: "1", was: "3", qty: "1" });
  assert.match(decodeURIComponent(bad.headers.get("location")), /less than/);
  assert.equal(qty("bmt-2022-sky", "L"), 1);
});

test("recount from a stale page is rejected instead of undoing a checkout or repeating a save", async () => {
  // Page showed 4 on the shelf, 4 sellable; a buyer then holds 2; staff confirms 4.
  await buy([{ id: "bmt-2022-sky", size: "L", qty: 2 }]);
  let r = await adminPost("/admin/stock", { product: "bmt-2022-sky", size: "L", shelf: "4", was: "4", qty: "4" });
  assert.match(decodeURIComponent(r.headers.get("location")), /Reload/);
  assert.equal(qty("bmt-2022-sky", "L"), 2);
  assert.equal(pool("L"), 63);
  r = await adminPost("/admin/stock", { product: "bmt-2022-sky", size: "L", shelf: "4" });
  assert.match(decodeURIComponent(r.headers.get("location")), /Reload/);
  // Two tabs both showing 4 shelf / 2 sellable, both counting 3: only the first save applies.
  for (const _ of [1, 2]) r = await adminPost("/admin/stock", { product: "bmt-2022-sky", size: "L", shelf: "3", was: "4", qty: "2" });
  assert.match(decodeURIComponent(r.headers.get("location")), /Reload/);
  assert.equal(qty("bmt-2022-sky", "L"), 1);
  assert.equal(pool("L"), 62);
});

test("stock page form carries the shelf and sellable counts it showed", async () => {
  await buy([{ id: "bmt-2022-sky", size: "L", qty: 2 }]);
  const html = await (await worker.fetch(new Request("https://w.dev/admin", { headers: auth }), env)).text();
  assert.match(html, /name="product" value="bmt-2022-sky"><input type="hidden" name="size" value="L"><input type="hidden" name="was" value="4"><input type="hidden" name="qty" value="2">/);
});

test("Stripe back link releases the shopper's hold", async () => {
  await buy([{ id: "bmt-2022-sky", size: "L", qty: 2 }]);
  const id = env.DB.raw.prepare("SELECT id FROM orders").get().id;
  assert.match(sessions.cs_0.form.get("cancel_url"), new RegExp(`/store/\\?canceled=${id}$`));
  const r = await worker.fetch(new Request("https://w.dev/cancel", { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ id }) }), env);
  assert.equal((await r.json()).stock["bmt-2022-sky"].L, 4);
  assert.deepEqual(status(), ["released"]);
  assert.equal(pool("L"), 65);
});

test("cancel leaves a paid order alone", async () => {
  await buy([{ id: "bmt-2022-sky", size: "L", qty: 1 }]);
  pay("cs_0");
  const id = env.DB.raw.prepare("SELECT id FROM orders").get().id;
  await worker.fetch(new Request("https://w.dev/cancel", { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ id }) }), env);
  assert.deepEqual(status(), ["held"]);
  assert.equal(qty("bmt-2022-sky", "L"), 3);
});

test("mystery pick must be a design made in that size; manifest neuters formulas", async () => {
  await buy([{ id: "mystery", size: "3XL", qty: 1 }]);
  pay("cs_0");
  sessions.cs_0.customer_details.name = "=HYPERLINK(1)";
  sessions.cs_0.collected_information.shipping_details.name = "=HYPERLINK(1)";
  await worker.scheduled({}, env);
  const id = env.DB.raw.prepare("SELECT id FROM orders").get().id;
  let r = await adminPost("/admin/pack", { id, pick: "bmmt-2026-aquatic" });
  assert.match(decodeURIComponent(r.headers.get("location")), /Pick a design/);
  r = await adminPost("/admin/pack", { id, pick: "bmt-2023-mint" });
  assert.match(decodeURIComponent(r.headers.get("location")), /marked packed/);
  assert.equal(qty("bmt-2023-mint", "3XL"), 0);
  await adminPost("/admin/unpack", { id });
  const csv = await (await worker.fetch(new Request("https://w.dev/admin/manifest.csv", { headers: auth }), env)).text();
  assert.match(csv, /"'=HYPERLINK\(1\)"/);
});

test("admin needs the password and same-origin posts", async () => {
  assert.equal((await worker.fetch(new Request("https://w.dev/admin"), env)).status, 401);
  assert.equal((await worker.fetch(new Request("https://w.dev/admin", { headers: { authorization: "Basic " + btoa("x:nope") } }), env)).status, 401);
  const page = await worker.fetch(new Request("https://w.dev/admin", { headers: auth }), env);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /BmMT 2026 Tote Bag/);
  assert.equal((await adminPost("/admin/stock", { product: "bmt-2024-sky", size: "L", shelf: "0" }, "https://evil.com")).status, 403);
});

test("rejects bad carts and other sites", async () => {
  assert.equal((await buy([{ id: "bmt-2024-sky", size: "S", qty: 101 }])).status, 400);
  assert.equal((await buy([{ id: "bmt-2024-sky", size: "3XL", qty: 1 }])).status, 400);
  assert.equal((await buy([{ id: "bmt-2026", size: "S", qty: 1 }])).status, 400);
  assert.equal((await buy([])).status, 400);
  assert.equal((await buy([{ id: "bmt-2024-sky", size: "S", qty: 1 }], "ship", "https://evil.com")).status, 403);
  const s = await worker.fetch(new Request("https://w.dev/stock", { headers: { origin: ORIGIN } }), env);
  assert.equal((await s.json()).pool.S, 74);
});

test("hidden BMT 2026 items: counted on the stock page, not sold, listed or in the mystery pool", async () => {
  const pub = await (await worker.fetch(new Request("https://w.dev/stock"), env)).json();
  assert.equal(pub.stock["bmt-2026-berry"], undefined);
  assert.equal(pub.stock["tote-bmt-2026"], undefined);
  assert.equal(pool("M"), 118);
  assert.equal((await buy([{ id: "bmt-2026-berry", size: "M", qty: 1 }])).status, 400);
  const html = await (await worker.fetch(new Request("https://w.dev/admin", { headers: auth }), env)).text();
  assert.match(html, /BMT 2026 Tote Bag <small>\(hidden from the store\)/);
  const r = await adminPost("/admin/stock", { product: "bmt-2026-berry", size: "M", shelf: "10", was: "11", qty: "11" });
  assert.match(decodeURIComponent(r.headers.get("location")), /Saved/);
  assert.equal(qty("bmt-2026-berry", "M"), 10);
  assert.equal(pool("M"), 118);
});

test("BMT 2026 Daisy sells and feeds the mystery pool", async () => {
  const pub = await (await worker.fetch(new Request("https://w.dev/stock"), env)).json();
  assert.equal(pub.stock["bmt-2026-daisy"].M, 75);
  assert.equal((await buy([{ id: "bmt-2026-daisy", size: "M", qty: 2 }])).status, 200);
  assert.equal(qty("bmt-2026-daisy", "M"), 73);
  assert.equal(pool("M"), 116);
});
