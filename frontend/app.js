const API = "/api";
const PAGE_SIZE = 12;

let token = localStorage.getItem("token") || "";
let currentUser = null;
try {
  currentUser = JSON.parse(localStorage.getItem("user") || "null");
} catch {
  currentUser = null;
  localStorage.removeItem("user");
}

const itemsById = new Map();
let itemsPage = 1;
let itemsTotal = 0;
let itemsSeq = 0;
let submitting = false;
let pendingReport = false;

const $ = id => document.getElementById(id);
const headers = () => (token ? { Authorization: `Bearer ${token}` } : {});
const escapeHtml = (value = "") =>
  String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function debounce(fn, ms = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function formatDate(value) {
  const date = new Date(value);
  // The API stores the date as UTC midnight; format in UTC so the card never
  // shows the previous day for a viewer west of Greenwich.
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleDateString("en-IN", { timeZone: "UTC" });
}

function setMessage(el, text, isError = false) {
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("error", Boolean(isError));
}

async function readError(res, fallback) {
  try {
    const body = await res.json();
    return body.message || fallback;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------- session ---
function saveSession(result) {
  token = result.token;
  currentUser = result.user;
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(currentUser));
}

function logout() {
  const wasLoggedIn = Boolean(token || currentUser);
  token = "";
  currentUser = null;
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  $("adminContent").innerHTML = "";
  $("reportMessage").textContent = "";
  $("reportMessage").classList.remove("error");
  closeAuth();
  updateNav();
  if (wasLoggedIn) {
    loadDashboard();
    loadItems(1);
  }
}

// A 401 anywhere means the token is dead: clear the session instead of letting
// the UI pretend the user's data vanished.
function authFailed(res) {
  if (res.status !== 401) return false;
  logout();
  showAuth("login");
  setMessage($("authMessage"), "Your session expired. Please log in again.", true);
  return true;
}

function updateNav() {
  $("authNav").innerHTML = currentUser
    ? `<span class="muted">Hi, ${escapeHtml(currentUser.name)}</span><button class="btn light" onclick="logout()">Logout</button>`
    : `<button class="btn light" onclick="showAuth('login')">Login</button><button class="btn" onclick="showAuth('register')">Register</button>`;
  const isAdmin = currentUser && currentUser.role === "admin";
  $("admin").classList.toggle("hidden", !isAdmin);
  if (!isAdmin) $("adminContent").innerHTML = "";
}

// ------------------------------------------------------------------ modal ---
function showAuth(mode) {
  $("authModal").classList.remove("hidden");
  $("authContent").innerHTML = `<h2>${mode === "login" ? "Welcome back" : "Create your account"}</h2>
    <p class="muted">${mode === "login" ? "Login to manage your campus reports." : "Join the campus lost and found community."}</p>
    <form id="authForm" class="auth-form">
      ${mode === "register" ? '<label>Full name<input name="name" required></label>' : ""}
      <label>Email address<input name="email" type="email" required></label>
      <label>Password<input name="password" type="password" minlength="8" required></label>
      <button class="btn" type="submit">${mode === "login" ? "Login" : "Register"}</button>
      <p id="authMessage" class="message" role="status" aria-live="polite"></p>
    </form>
    <p class="muted">${mode === "login" ? 'New here? <a href="#" onclick="showAuth(\'register\');return false">Register</a>' : 'Already registered? <a href="#" onclick="showAuth(\'login\');return false">Login</a>'}</p>`;

  $("authForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    const data = Object.fromEntries(new FormData(event.target));
    button.disabled = true;
    setMessage($("authMessage"), "Please wait…");
    try {
      const res = await fetch(`${API}/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.message || "Could not sign you in");
      saveSession(result);
      closeAuth();
      updateNav();
      loadDashboard();
      loadItems(1);
      if (pendingReport) {
        pendingReport = false;
        $("reportForm").requestSubmit();
      }
    } catch (err) {
      setMessage($("authMessage"), err.message, true);
    } finally {
      button.disabled = false;
    }
  });

  const firstInput = $("authContent").querySelector("input");
  if (firstInput) firstInput.focus();
}

function closeAuth() {
  $("authModal").classList.add("hidden");
  // Do not leave a report queued: logging in an hour later should not submit it.
  pendingReport = false;
}

function showClaim(itemId) {
  const item = itemsById.get(String(itemId));
  const title = item ? item.title : "this item";
  if (!token) {
    showAuth("login");
    return;
  }
  $("authModal").classList.remove("hidden");
  $("authContent").innerHTML = `<h2>Claim this item</h2>
    <p class="muted">${escapeHtml(title)}</p>
    <form id="claimForm" class="auth-form">
      <label>How can you prove it is yours?<textarea name="message" rows="4" maxlength="1000" required placeholder="Colour, marks, contents, when you lost it…"></textarea></label>
      <button class="btn" type="submit">Submit claim</button>
      <p id="claimMessage" class="message" role="status" aria-live="polite"></p>
    </form>`;
  $("claimForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    const message = new FormData(event.target).get("message");
    if (!String(message).trim()) return setMessage($("claimMessage"), "Please explain how you can identify the item.", true);
    button.disabled = true;
    try {
      const res = await fetch(`${API}/claims`, {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, message })
      });
      if (authFailed(res)) return;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not submit the claim");
      closeAuth();
      loadItems(1);
      loadDashboard();
      alert(data.message || "Claim submitted");
    } catch (err) {
      setMessage($("claimMessage"), err.message, true);
    } finally {
      button.disabled = false;
    }
  });
  const box = $("authContent").querySelector("textarea");
  if (box) box.focus();
}

// ------------------------------------------------------------------ items ---
function itemCard(item) {
  const owner = String(item.postedBy?._id || item.postedBy);
  const mine = currentUser && owner === currentUser.id;
  const canClaim = item.status === "open" && !mine;
  const statusTag = item.status && item.status !== "open"
    ? `<span class="tag status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>`
    : "";

  return `<article class="item-card">
    <div class="item-image">${
      item.image
        ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" onerror="this.replaceWith(document.createTextNode('📷'))">`
        : (item.category === "Electronics" ? "🎧" : item.category === "Books & Notes" ? "📚" : item.category === "ID & Cards" ? "🪪" : "🎒")
    }</div>
    <div class="item-body">
      <span class="tag">${escapeHtml(item.type)} • ${escapeHtml(item.category)}</span> ${statusTag}
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.description)}</p>
      <div class="item-meta">📍 ${escapeHtml(item.location)} &nbsp; · &nbsp; ${formatDate(item.date)}</div>
      ${canClaim ? `<button class="btn" onclick="showClaim('${item._id}')">Submit a claim</button>` : ""}
    </div>
  </article>`;
}

async function loadItems(page = 1) {
  const grid = $("itemsGrid");
  const more = $("itemsMore");
  const seq = ++itemsSeq;

  const params = new URLSearchParams();
  if ($("search").value.trim()) params.set("search", $("search").value.trim());
  if ($("typeFilter").value) params.set("type", $("typeFilter").value);
  if ($("categoryFilter").value) params.set("category", $("categoryFilter").value);
  if ($("locationFilter").value.trim()) params.set("location", $("locationFilter").value.trim());
  params.set("page", String(page));
  params.set("limit", String(PAGE_SIZE));

  if (page === 1) {
    grid.innerHTML = '<p class="muted">Loading reports…</p>';
    more.innerHTML = "";
  }

  try {
    const res = await fetch(`${API}/items?${params}`);
    if (seq !== itemsSeq) return; // a newer search already went out
    if (!res.ok) throw new Error(await readError(res, "Could not load reports"));
    const items = await res.json();
    if (seq !== itemsSeq) return;

    itemsTotal = Number(res.headers.get("X-Total-Count") || items.length);
    itemsPage = page;

    if (!items.length) {
      if (page === 1) grid.innerHTML = '<p class="muted">No reports found. Try another search.</p>';
      else more.innerHTML = '<p class="muted">That is all of them.</p>';
      return;
    }

    items.forEach(item => itemsById.set(String(item._id), item));
    const html = items.map(itemCard).join("");
    if (page === 1) grid.innerHTML = html;
    else grid.insertAdjacentHTML("beforeend", html);

    const shown = grid.querySelectorAll(".item-card").length;
    more.innerHTML = shown < itemsTotal
      ? `<button class="btn light" onclick="loadItems(${page + 1})">Load more (${shown} of ${itemsTotal})</button>`
      : `<p class="muted">Showing all ${itemsTotal} report${itemsTotal === 1 ? "" : "s"}.</p>`;
  } catch (err) {
    if (seq !== itemsSeq) return;
    grid.innerHTML = `<p class="muted">${escapeHtml(err.message)}. Check your connection and refresh.</p>`;
  }
}

// -------------------------------------------------------------- dashboard ---
async function loadDashboard() {
  const box = $("dashboardContent");
  if (!token || !currentUser) {
    box.innerHTML = '<p class="muted">Login to view your reports and claims.</p>';
    return;
  }
  try {
    const [itemsRes, claimsRes] = await Promise.all([
      fetch(`${API}/items/mine`, { headers: headers() }),
      fetch(`${API}/claims/mine`, { headers: headers() })
    ]);
    if (authFailed(itemsRes) || authFailed(claimsRes)) return;

    const mineData = await itemsRes.json().catch(() => []);
    const claimsData = await claimsRes.json().catch(() => []);
    if (!itemsRes.ok || !claimsRes.ok) throw new Error("Could not load your dashboard");

    const mine = Array.isArray(mineData) ? mineData : [];
    const claims = Array.isArray(claimsData) ? claimsData : [];

    const rows = mine.map(item => `<div class="dashboard-row">
        <span><b>${escapeHtml(item.title)}</b><br><small>${escapeHtml(item.type)} · ${escapeHtml(item.status)}</small></span>
        <span>
          ${item.status !== "returned" ? `<button class="small-btn" onclick="markReturned('${item._id}')">Mark returned</button>` : ""}
          <button class="small-btn" onclick="deleteItem('${item._id}')">Delete</button>
        </span>
      </div>`).join("");

    const claimRows = claims.map(claim => `<div class="dashboard-row">
        <span><b>${escapeHtml(claim.item?.title || "Item")}</b><br><small>${escapeHtml(claim.status)} · ${escapeHtml(claim.message)}</small></span>
      </div>`).join("");

    box.innerHTML = `<h3>My reports (${mine.length})</h3>
      <div class="dashboard-list">${rows || '<p class="muted">You have not posted any items.</p>'}</div>
      <h3 style="margin-top:25px">My claims (${claims.length})</h3>
      <div class="dashboard-list">${claimRows || '<p class="muted">You have not submitted any claims.</p>'}</div>`;

    if (currentUser.role === "admin") loadAdmin();
  } catch (err) {
    box.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

async function markReturned(id) {
  if (!confirm("Mark this item as returned? It will leave the public list.")) return;
  try {
    const res = await fetch(`${API}/items/${id}`, {
      method: "PUT",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ status: "returned" })
    });
    if (authFailed(res)) return;
    const data = await res.json().catch(() => ({}));
    alert(data.message || (res.ok ? "Marked as returned" : "Could not update the report"));
    loadDashboard();
    loadItems(1);
  } catch {
    alert("Could not reach the server. Please try again.");
  }
}

async function deleteItem(id) {
  if (!confirm("Delete this report?")) return;
  try {
    const res = await fetch(`${API}/items/${id}`, { method: "DELETE", headers: headers() });
    if (authFailed(res)) return;
    const data = await res.json().catch(() => ({}));
    if (res.ok) itemsById.delete(String(id));
    alert(data.message || "Request completed");
    loadItems(1);
    loadDashboard();
  } catch {
    alert("Could not reach the server. Please try again.");
  }
}

// ------------------------------------------------------------------ admin ---
async function loadAdmin() {
  const box = $("adminContent");
  if (!currentUser || currentUser.role !== "admin") return;
  try {
    const [statsRes, claimsRes] = await Promise.all([
      fetch(`${API}/admin/stats`, { headers: headers() }),
      fetch(`${API}/claims?limit=50`, { headers: headers() })
    ]);
    if (authFailed(statsRes) || authFailed(claimsRes)) return;
    if (!statsRes.ok || !claimsRes.ok) throw new Error("Admin data is not available");

    const stats = await statsRes.json().catch(() => ({}));
    const claimsData = await claimsRes.json().catch(() => []);
    const claims = Array.isArray(claimsData) ? claimsData : [];

    const rows = claims.map(claim => `<div class="dashboard-row">
        <span><b>${escapeHtml(claim.item?.title || "Item")}</b><br>
        <small>${escapeHtml(claim.claimant?.name || "Student")} · ${escapeHtml(claim.message)} · ${escapeHtml(claim.status)}</small></span>
        ${claim.status === "pending"
          ? `<span><button class="small-btn" onclick="reviewClaim('${claim._id}','approved')">Approve</button>
             <button class="small-btn" onclick="reviewClaim('${claim._id}','rejected')">Reject</button></span>`
          : ""}
      </div>`).join("");

    box.innerHTML = `<div class="stats">
        <div><strong>${stats.users ?? 0}</strong><span>Students</span></div>
        <div><strong>${stats.items ?? 0}</strong><span>On the board</span></div>
        <div><strong>${stats.lost ?? 0}</strong><span>Lost</span></div>
        <div><strong>${stats.found ?? 0}</strong><span>Found</span></div>
        <div><strong>${stats.pendingClaims ?? 0}</strong><span>Pending claims</span></div>
        <div><strong>${stats.returned ?? 0}</strong><span>Returned</span></div>
        <div><strong>${stats.allItems ?? 0}</strong><span>All reports</span></div>
      </div>
      <h3>Manage claims</h3>
      <div class="dashboard-list">${rows || '<p class="muted">No claims yet.</p>'}</div>`;
  } catch (err) {
    box.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

async function reviewClaim(id, status) {
  try {
    const res = await fetch(`${API}/claims/${id}`, {
      method: "PATCH",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    });
    if (authFailed(res)) return;
    const data = await res.json().catch(() => ({}));
    alert(data.message || "Request completed");
    loadDashboard(); // re-renders the admin panel too
    loadItems(1);
  } catch {
    alert("Could not reach the server. Please try again.");
  }
}

// ------------------------------------------------------------ report form ---
$("reportForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (submitting) return;
  if (!token) {
    pendingReport = true;
    setMessage($("reportMessage"), "Please login to submit your report — it will send automatically.", true);
    showAuth("login");
    return;
  }

  const button = event.target.querySelector('button[type="submit"]');
  submitting = true;
  button.disabled = true;
  setMessage($("reportMessage"), "Submitting…");

  try {
    const res = await fetch(`${API}/items`, { method: "POST", headers: headers(), body: new FormData(event.target) });
    if (authFailed(res)) return;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Could not submit your report");
    event.target.reset();
    setDefaultDate();
    setMessage($("reportMessage"), "Your report has been submitted successfully.");
    loadItems(1);
    loadDashboard();
  } catch (err) {
    setMessage($("reportMessage"), err.message, true);
  } finally {
    submitting = false;
    button.disabled = false;
  }
});

// ------------------------------------------------------------------- init ---
function localToday() {
  // toISOString() is UTC: in IST that is yesterday until 05:29, which would make
  // today unpickable.
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setDefaultDate() {
  const field = $("reportForm").elements.date;
  const today = localToday();
  field.max = today;
  field.value = today;
}

$("authModal").addEventListener("click", event => {
  if (event.target.id === "authModal") closeAuth();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("authModal").classList.contains("hidden")) closeAuth();
});

["search", "locationFilter"].forEach(id => $(id).addEventListener("input", debounce(() => loadItems(1), 300)));
["typeFilter", "categoryFilter"].forEach(id => $(id).addEventListener("change", () => loadItems(1)));

setDefaultDate();
updateNav();
loadItems(1);
loadDashboard();

// Revalidate a stored session so a dead token is cleared on load, not after the
// first failed action.
if (token) {
  fetch(`${API}/auth/me`, { headers: headers() })
    .then(res => { if (!res.ok) logout(); })
    .catch(() => {});
}
