// DOM-level test: loads the real index.html and app.js in jsdom with a stubbed
// API, then drives the UI the way a user would. Not part of the repo's npm
// scripts (jsdom is installed with --no-save); run it manually.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const root = __dirname; // repo root: the test lives next to package.json
const html = fs.readFileSync(path.join(root, "frontend/index.html"), "utf8");
const code = fs.readFileSync(path.join(root, "frontend/app.js"), "utf8");

const items = [
  { _id: "65f000000000000000000001", title: "Blue bottle", type: "lost", category: "Accessories", description: "Steel bottle", location: "Library", date: "2026-11-20T00:00:00.000Z", status: "open", image: "", postedBy: { _id: "other" } },
  { _id: "65f000000000000000000002", title: "Calculator", type: "found", category: "Electronics", description: "Casio fx-991", location: "Block B", date: "2026-11-19T00:00:00.000Z", status: "claimed", image: "", postedBy: { _id: "other" } },
  { _id: "65f000000000000000000003", title: "Mine", type: "lost", category: "Other", description: "Own item", location: "Hostel", date: "2026-11-18T00:00:00.000Z", status: "open", image: "", postedBy: { _id: "65f0000000000000000000aa" } }
];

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

const dom = new JSDOM(html, { url: "http://localhost:5000/", runScripts: "outside-only", pretendToBeVisual: true });
const { window } = dom;

window.fetch = async (url, opts = {}) => {
  calls.push(String(url));
  const u = String(url);
  if (u.includes("/api/items/mine")) return makeResponse([], { status: 401 });
  if (u.includes("/api/claims/mine")) return makeResponse([], { status: 401 });
  if (u.includes("/api/auth/me")) return makeResponse({ message: "no" }, { status: 401 });
  if (u.includes("/api/items?")) return makeResponse(items, { headers: { "x-total-count": "3" } });
  if (u.includes("/api/claims")) return makeResponse({ message: "Claim submitted" }, { status: 201 });
  return makeResponse({});
};
window.alert = () => {};
window.confirm = () => true;
window.HTMLElement.prototype.scrollIntoView = () => {};

window.localStorage.setItem("token", "stale.jwt.value");
window.localStorage.setItem("user", JSON.stringify({ id: "65f0000000000000000000aa", name: "Test", role: "admin" }));

const errors = [];
window.addEventListener("error", event => errors.push(String(event.error || event.message)));

window.eval(code);

const results = [];
const ok = (cond, msg) => results.push(`${cond ? "PASS" : "FAIL"}  ${msg}`);
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await wait(120);

  const doc = window.document;
  ok(errors.length === 0, `app.js runs without a load-time error${errors.length ? " -> " + errors[0] : ""}`);
  ok(typeof window.showAuth === "function", "showAuth is a global (inline onclick can reach it)");
  ok(typeof window.loadItems === "function", "loadItems is a global");
  ok(typeof window.showClaim === "function", "showClaim is a global");

  ok(doc.querySelectorAll(".item-card").length === 3, `grid renders 3 cards (got ${doc.querySelectorAll(".item-card").length})`);
  ok(doc.querySelector("#itemsMore").textContent.includes("Showing all 3"), "pagination footer shows the total");
  ok(doc.querySelectorAll(".item-card .tag.status-claimed").length === 1, "claimed item shows a status badge");
  ok(doc.querySelectorAll(".item-card button").length === 2, `claim button hidden on own item and on claimed item (got ${doc.querySelectorAll(".item-card button").length})`);
  ok(doc.querySelector("#dashboardContent").textContent.includes("Login to view"), "logged-out dashboard shows the login prompt");

  window.showAuth("login");
  ok(!doc.getElementById("authModal").classList.contains("hidden"), "login modal opens");
  ok(doc.querySelector("#authForm input[name=email]"), "login form rendered");
  doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  ok(doc.getElementById("authModal").classList.contains("hidden"), "Escape closes the modal");

  window.showAuth("register");
  doc.getElementById("authModal").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  ok(doc.getElementById("authModal").classList.contains("hidden"), "clicking the backdrop closes the modal");

  window.showClaim("65f000000000000000000001");
  ok(!doc.getElementById("authModal").classList.contains("hidden"), "claim modal opens for a logged-out visitor");
  ok(doc.getElementById("authForm") !== null, "claim flow reuses the modal and shows the login form first");

  const today = new Date().toISOString().slice(0, 10);
  ok(doc.querySelector('#reportForm input[name=date]').max === today, "date input is capped at today");

  ok(doc.querySelector('#search').getAttribute("aria-label") === "Search items", "search field has an accessible name");
  ok(doc.querySelector('link[rel=icon]').getAttribute("href") === "favicon.svg", "favicon is linked");

  ok(calls.some(u => u.includes("/api/auth/me")), "stored session is revalidated on load");

  console.log(results.join("\n"));
  const failed = results.filter(r => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
