// Smoke test without a real MongoDB: stubs mongoose so the HTTP layer can be
// exercised end to end (routes, validation, static files, error handling).
process.env.MONGO_URI = "mongodb://stub";
process.env.JWT_SECRET = "test_secret_test_secret_test_secret";
process.env.PORT = "5099";
// Blank (not delete) these: dotenv only fills keys that are missing, so a real
// .env on the machine would otherwise switch the admin-creation block back on.
process.env.ADMIN_EMAIL = "";
process.env.ADMIN_PASSWORD = "";

const mongoose = require("mongoose");
mongoose.connect = async () => { console.log("[stub] mongoose.connect"); };
mongoose.connection.close = async () => {};

const Item = require("./backend/models/Item");
const Claim = require("./backend/models/Claim");
const User = require("./backend/models/User");

// Mimics a Mongoose Query: chainable, and only settles when awaited.
const chain = (value, error) => {
  const p = {
    populate: () => p,
    sort: () => p,
    skip: () => p,
    select: () => p,
    limit: async () => value,
    then: (res, rej) => (error ? Promise.reject(error) : Promise.resolve(value)).then(res, rej)
  };
  return p;
};
Item.find = () => chain([]);
Item.countDocuments = async () => 0;
let findByIdResult = null;
Item.findById = id => {
  if (!mongoose.isValidObjectId(id)) {
    const err = new Error(`Cast to ObjectId failed for value "${id}"`);
    err.name = "CastError";
    return chain(null, err);
  }
  return chain(findByIdResult);
};
Claim.find = () => chain([]);
User.findOne = () => chain(null);

// --- auth + upload stubs -----------------------------------------------------
const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const { uploadDir } = require("./backend/config");
const token = jwt.sign({ id: "65f000000000000000000001" }, process.env.JWT_SECRET, { expiresIn: "1h" });
User.findById = () => chain({ _id: "65f000000000000000000001", name: "Test Student", email: "t@campus.edu", role: "student" });
Item.create = async doc => ({ _id: "65f0000000000000000000aa", ...doc });
Claim.create = async doc => ({ _id: "65f0000000000000000000bb", status: "pending", ...doc });

require("./backend/server");

const base = "http://127.0.0.1:5099";
const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push(`PASS  ${name}${detail ? "  (" + detail + ")" : ""}`);
  } catch (err) {
    results.push(`FAIL  ${name}  -> ${err.message}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  for (let i = 0; i < 40; i++) {
    try { await fetch(base + "/api/health"); break; } catch { await new Promise(r => setTimeout(r, 250)); }
  }

  await check("GET /api/health returns ok", async () => {
    const res = await fetch(base + "/api/health");
    const body = await res.json();
    expect(res.status === 200 && body.status === "ok", `status ${res.status}`);
    return `status ${body.status}`;
  });

  await check("GET / serves the HTML app", async () => {
    const res = await fetch(base + "/");
    const html = await res.text();
    expect(res.status === 200 && html.includes("CampusFind"), "html missing");
    return `${html.length} bytes`;
  });

  await check("GET /app.js is valid JS (served)", async () => {
    const res = await fetch(base + "/app.js");
    const js = await res.text();
    expect(res.status === 200 && js.includes("function showAuth"), "app.js not served");
    new Function(js.replace(/document\./g, "0 && document.")); // parse only
    return "parsed";
  });

  await check("unknown /api route returns JSON 404", async () => {
    const res = await fetch(base + "/api/does-not-exist");
    const body = await res.json();
    expect(res.status === 404 && body.message === "API route not found", `status ${res.status}`);
    return body.message;
  });

  await check("register rejects invalid email", async () => {
    const res = await fetch(base + "/api/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Test User", email: "not-an-email", password: "password123" })
    });
    const body = await res.json();
    expect(res.status === 400 && /valid email/.test(body.message), `${res.status} ${body.message}`);
    return body.message;
  });

  await check("register rejects short password", async () => {
    const res = await fetch(base + "/api/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Test User", email: "a@b.com", password: "short" })
    });
    const body = await res.json();
    expect(res.status === 400 && /8 characters/.test(body.message), `${res.status} ${body.message}`);
    return body.message;
  });

  await check("login with unknown user is 401 JSON", async () => {
    const res = await fetch(base + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "a@b.com", password: "password123" })
    });
    const body = await res.json();
    expect(res.status === 401 && /Incorrect/.test(body.message), `${res.status}`);
    return body.message;
  });

  await check("GET /api/items survives regex characters in search", async () => {
    const res = await fetch(base + "/api/items?search=(*[");
    const body = await res.json();
    expect(res.status === 200 && Array.isArray(body), `status ${res.status}`);
    return `total header ${res.headers.get("x-total-count")}`;
  });

  await check("POST /api/items without token is 401", async () => {
    const res = await fetch(base + "/api/items", { method: "POST", body: new FormData() });
    expect(res.status === 401, `status ${res.status}`);
    return "unauthorised";
  });

  await check("bad item id returns JSON 400/404", async () => {
    const res = await fetch(base + "/api/items/not-an-objectid");
    const body = await res.json();
    expect([400, 404].includes(res.status), `status ${res.status}`);
    return `${res.status} ${body.message}`;
  });

  await check("POST /api/items accepts a valid image upload", async () => {
    const form = new FormData();
    form.set("title", "Blue bottle");
    form.set("type", "lost");
    form.set("category", "Accessories");
    form.set("description", "Blue steel bottle with a dent on the base");
    form.set("location", "Library");
    form.set("date", "2026-11-20");
    form.set("image", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "bottle.png");
    const res = await fetch(base + "/api/items", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const body = await res.json();
    expect(res.status === 201, `${res.status} ${JSON.stringify(body)}`);
    const saved = path.join(uploadDir, path.basename(body.item.image));
    expect(fs.existsSync(saved), "file not written to upload dir");
    fs.unlinkSync(saved);
    return `saved ${path.basename(saved)}`;
  });

  await check("POST /api/items rejects a non-image file", async () => {
    const form = new FormData();
    ["title: x", "type: lost", "category: Other", "description: y", "location: z", "date: 2026-11-20"].forEach(pair => {
      const [k, v] = pair.split(": ");
      form.set(k, v);
    });
    form.set("image", new Blob([Buffer.from("hello")], { type: "text/plain" }), "notes.txt");
    const res = await fetch(base + "/api/items", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const body = await res.json();
    expect(res.status === 400 && /Only JPG/.test(body.message), `${res.status} ${body.message}`);
    return body.message;
  });

  await check("POST /api/items rejects a file over 3 MB", async () => {
    const form = new FormData();
    ["title: x", "type: lost", "category: Other", "description: y", "location: z", "date: 2026-11-20"].forEach(pair => {
      const [k, v] = pair.split(": ");
      form.set(k, v);
    });
    form.set("image", new Blob([Buffer.alloc(4 * 1024 * 1024)], { type: "image/png" }), "big.png");
    const res = await fetch(base + "/api/items", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const body = await res.json();
    expect(res.status === 400 && /3 MB/.test(body.message), `${res.status} ${body.message}`);
    return body.message;
  });

  await check("malformed JSON body is 400, not 500", async () => {
    const res = await fetch(base + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad json"
    });
    const body = await res.json();
    expect(res.status === 400, `${res.status} ${body.message}`);
    return body.message;
  });

  await check("duplicate email race returns 409, not 500", async () => {
    const original = User.create;
    User.create = async () => { const err = new Error("E11000 duplicate key"); err.code = 11000; throw err; };
    try {
      const res = await fetch(base + "/api/auth/register", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Race User", email: "race@campus.edu", password: "password123" })
      });
      const body = await res.json();
      expect(res.status === 409, `${res.status} ${body.message}`);
      return body.message;
    } finally { User.create = original; }
  });

  await check("missing upload returns 404, not the app shell", async () => {
    const res = await fetch(base + "/uploads/does-not-exist.jpg");
    const body = await res.json();
    expect(res.status === 404, `${res.status}`);
    expect(!/CampusFind/.test(body.message || ""), "served HTML");
    return body.message;
  });

  await check("upload named .html is stored with an image extension", async () => {
    const form = new FormData();
    ["title: Evil", "type: lost", "category: Other", "description: x", "location: y", "date: 2026-11-20"].forEach(pair => {
      const [k, v] = pair.split(": ");
      form.set(k, v);
    });
    form.set("image", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "evil.html");
    const res = await fetch(base + "/api/items", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const body = await res.json();
    expect(res.status === 201, `${res.status} ${JSON.stringify(body)}`);
    expect(/\.png$/.test(body.item.image), `stored as ${body.item.image}`);
    fs.unlinkSync(path.join(uploadDir, path.basename(body.item.image)));
    return body.item.image;
  });

  await check("rejected report leaves no orphan file behind", async () => {
    const before = fs.readdirSync(uploadDir).length;
    const form = new FormData();
    form.set("title", "No category");
    form.set("type", "lost");
    form.set("category", "Other");
    form.set("location", "Library");
    form.set("date", "2026-11-20");
    form.set("image", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "x.png");
    const res = await fetch(base + "/api/items", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    expect(res.status === 400, `${res.status}`);
    await new Promise(r => setTimeout(r, 100));
    const after = fs.readdirSync(uploadDir).length;
    expect(after === before, `files went ${before} -> ${after}`);
    return "no orphan";
  });

  await check("claim on an item that is already claimed is refused", async () => {
    findByIdResult = { _id: "65f0000000000000000000cc", status: "claimed", postedBy: "65f0000000000000000000dd" };
    try {
      const res = await fetch(base + "/api/claims", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: "65f0000000000000000000cc", message: "It is mine" })
      });
      const body = await res.json();
      expect(res.status === 400 && /no longer available/.test(body.message), `${res.status} ${body.message}`);
      return body.message;
    } finally { findByIdResult = null; }
  });

  await check("security headers are set and Express is not advertised", async () => {
    const res = await fetch(base + "/api/health");
    expect(res.headers.get("x-content-type-options") === "nosniff", "no nosniff");
    expect(res.headers.get("x-powered-by") === null, "x-powered-by leaked");
    return "nosniff, no x-powered-by";
  });

  await check("a bad token gets 401, not a crash", async () => {
    const res = await fetch(base + "/api/items/mine", { headers: { Authorization: "Bearer not.a.jwt" } });
    expect(res.status === 401, `${res.status}`);
    return "401";
  });

  await check("absurd page number is clamped", async () => {
    const res = await fetch(base + "/api/items?page=999999999999&limit=100");
    expect(res.status === 200, `${res.status}`);
    return "200";
  });

  console.log("\n" + results.join("\n"));
  const failed = results.filter(r => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
