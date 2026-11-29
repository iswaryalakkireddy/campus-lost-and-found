// DOM-level test: loads the real index.html and app.js in jsdom with a stubbed
// API, then drives the UI the way a user would. No browser, no database.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const root = __dirname; // repo root: the test lives next to package.json
const html = fs.readFileSync(path.join(root, "frontend/index.html"), "utf8");
const code = fs.readFileSync(path.join(root, "frontend/app.js"), "utf8");

const TOTAL = 15;
const items = Array.from({ length: TOTAL }, (_, i) => ({
  _id: `65f0000000000000000000${String(i).padStart(2, "0")}`,
  title: `Item ${i + 1}`,
  type: i % 2 ? "found" : "lost",
  category: "Other",
  description: "Something",
  location: "Library",
  date: "2026-11-20T00:00:00.000Z",
  status: i === 1 ? "claimed" : "open",
  image: "",
  postedBy: { _id: i === 2 ? "65f0000000000000000000aa" : "other" }
}));

const calls = [];
function makeResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[String(name).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

// "dangerously" so inline onclick handlers compile; app.js is still eval-ed by hand.
const dom = new JSDOM(html, { url: "http://localhost:5000/", runScripts: "dangerously", pretendToBeVisual: true });
const { window } = dom;

window.fetch = async (url, opts = {}) => {
  const u = String(url);
  calls.push(u);
  if (u.includes("/api/items/mine")) return makeResponse([], { status: 200 });
  if (u.includes("/api/claims/mine")) return makeResponse([], { status: 200 });
  if (u.includes("/api/auth/me")) return makeResponse({ user: { id: "65f0000000000000000000aa", name: "Test", role: "admin" } });
  if (u.includes("/api/admin/stats")) return makeResponse({ users: 2, items: 14, lost: 7, found: 7, pendingClaims: 1, returned: 1, allItems: 15 });
  if (u.includes("/api/claims?limit=")) return makeResponse([]);
  if (u.includes("/api/claims")) return makeResponse({ message: "Claim submitted" }, { status: 201 });
  if (u.includes("/api/items?")) {
    const params = new URL(u, "http://x").searchParams;
    const page = Number(params.get("page") || 1);
    const limit = Number(params.get("limit") || 12);
    const slice = items.slice((page - 1) * limit, page * limit);
    return makeResponse(slice, { headers: { "x-total-count": String(TOTAL) } });
  }
  return makeResponse({});
};
window.alert = () => {};
window.confirm = () => true;

window.localStorage.setItem("token", "stale.jwt.value");
window.localStorage.setItem("user", JSON.stringify({ id: "65f0000000000000000000aa", name: "Test", role: "admin" }));

const errors = [];
window.addEventListener("error", event => errors.push(String(event.error || event.message)));

window.eval(code);

const results = [];
const ok = (cond, msg) => results.push(`${cond ? "PASS" : "FAIL"}  ${msg}`);
const wait = ms => new Promise(r => setTimeout(r, ms));
const cardIds = doc => [...doc.querySelectorAll(".item-card")].map(el => el.querySelector("h3").textContent);

(async () => {
  await wait(120);
  const doc = window.document;

  ok(errors.length === 0, `app.js runs without a load-time error${errors.length ? " -> " + errors[0] : ""}`);
  ok(typeof window.showAuth === "function", "showAuth is a global (inline onclick can reach it)");
  ok(typeof window.loadItems === "function", "loadItems is a global");
  ok(typeof window.showClaim === "function", "showClaim is a global");

  ok(doc.querySelectorAll(".item-card").length === 12, `first page renders 12 cards (got ${doc.querySelectorAll(".item-card").length})`);
  ok(doc.querySelector("#itemsMore").textContent.includes("12 of 15"), "pagination footer shows 12 of 15");
  ok(doc.querySelectorAll(".item-card .tag.status-claimed").length === 1, "claimed item shows a status badge");
  ok(doc.querySelectorAll(".item-card button").length === 10, `claim button hidden on own and claimed items (got ${doc.querySelectorAll(".item-card button").length})`);
  ok(doc.querySelector("#dashboardContent").textContent.includes("My reports"), "logged-in dashboard renders your reports");
  ok(!doc.getElementById("admin").classList.contains("hidden"), "admin section is shown to an admin");

  // --- pagination -----------------------------------------------------------
  doc.querySelector("#itemsMore button").click();
  await wait(120);
  ok(doc.querySelectorAll(".item-card").length === 15, `load more appends to 15 cards (got ${doc.querySelectorAll(".item-card").length})`);
  ok(new Set(cardIds(doc)).size === 15, "no duplicate cards after load more");
  ok(doc.querySelector("#itemsMore").textContent.includes("Showing all 15"), "footer reports the full total");

  window.loadItems(3);
  await wait(120);
  ok(doc.querySelectorAll(".item-card").length === 15, `an empty page keeps the existing cards (got ${doc.querySelectorAll(".item-card").length})`);
  ok(doc.querySelector("#itemsMore").textContent.includes("That is all of them"), "empty page shows the end-of-list message");

  window.loadItems(1);
  await wait(120);
  ok(doc.querySelectorAll(".item-card").length === 12, `reloading page 1 replaces instead of appending (got ${doc.querySelectorAll(".item-card").length})`);

  // --- modal ----------------------------------------------------------------
  window.showAuth("login");
  ok(!doc.getElementById("authModal").classList.contains("hidden"), "login modal opens");
  ok(doc.querySelector("#authForm input[name=email]"), "login form rendered");
  doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  ok(doc.getElementById("authModal").classList.contains("hidden"), "Escape closes the modal");

  window.showAuth("register");
  doc.getElementById("authModal").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  ok(doc.getElementById("authModal").classList.contains("hidden"), "clicking the backdrop closes the modal");

  window.showClaim("65f000000000000000000000");
  ok(!doc.getElementById("authModal").classList.contains("hidden"), "claim modal opens");
  ok(doc.getElementById("claimForm") && doc.querySelector("#claimForm textarea"), "logged-in user gets the claim form, not the login form");

  window.logout();
  window.showClaim("65f000000000000000000000");
  ok(doc.getElementById("authForm") !== null, "logged-out user is sent to login before claiming");
  window.closeAuth();

  // --- form + a11y ----------------------------------------------------------
  const localToday = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  ok(doc.querySelector("#reportForm input[name=date]").max === localToday, "date input is capped at the local today, not the UTC day");
  ok(doc.querySelector("#search").getAttribute("aria-label") === "Search items", "search field has an accessible name");
  ok(doc.querySelector("link[rel=icon]").getAttribute("href") === "favicon.svg", "favicon is linked");

  ok(calls.some(u => u.includes("/api/auth/me")), "stored session is revalidated on load");

  console.log(results.join("\n"));
  const failed = results.filter(r => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
