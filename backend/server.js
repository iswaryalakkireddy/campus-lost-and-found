require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const path = require("path");
const bcrypt = require("bcryptjs");

const { uploadDir } = require("./config");
const authRoutes = require("./routes/auth");
const itemRoutes = require("./routes/items");
const claimRoutes = require("./routes/claims");
const adminRoutes = require("./routes/admin");
const User = require("./models/User");

// ---- Fail fast on missing configuration -------------------------------------
const required = ["MONGO_URI", "JWT_SECRET"];
const missing = required.filter(key => !process.env[key]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const app = express();
const indexHtml = path.join(__dirname, "../frontend/index.html");

// Only trust the proxy in front of us when we are actually deployed behind one,
// otherwise a client can spoof X-Forwarded-For and dodge the rate limiters.
app.set("trust proxy", process.env.TRUST_PROXY === "1" ? 1 : false);
app.disable("x-powered-by");

// The SPA is served from this same origin, so cross-origin access is closed by
// default. Set CORS_ORIGIN if the frontend ever moves to another domain.
app.use(cors(process.env.CORS_ORIGIN ? { origin: process.env.CORS_ORIGIN.split(",") } : { origin: false }));

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "no-referrer");
  next();
});

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use("/uploads", express.static(uploadDir, { maxAge: "7d" }));
// A missing photo must be a 404, not the HTML app shell.
app.use("/uploads", (req, res) => res.status(404).json({ message: "File not found" }));
app.use(express.static(path.join(__dirname, "../frontend")));

app.get("/api/health", (req, res) =>
  res.json({ status: "ok", uptime: Math.round(process.uptime()), time: new Date().toISOString() })
);
app.use("/api/auth", authRoutes);
app.use("/api/items", itemRoutes);
app.use("/api/claims", claimRoutes);
app.use("/api/admin", adminRoutes);

// Unknown API route -> JSON 404 (not the HTML app shell).
app.use("/api", (req, res) => res.status(404).json({ message: "API route not found" }));

// Any other GET -> single page app, except paths that look like a static file.
app.get("*", (req, res) => {
  if (path.extname(req.path)) return res.status(404).json({ message: "Not found" });
  res.sendFile(indexHtml);
});

// Central error handler: always answer with JSON.
app.use((err, req, res, next) => {
  if (err && (err.name === "MulterError" || /Only JPG|images are allowed/i.test(err.message || ""))) {
    const message =
      err.code === "LIMIT_FILE_SIZE" ? "Image must be 3 MB or smaller" : err.message || "Invalid upload";
    return res.status(400).json({ message });
  }
  if (err && err.name === "CastError") {
    return res.status(400).json({ message: "Invalid id" });
  }
  if (err && err.name === "ValidationError") {
    return res.status(400).json({ message: "Validation failed", errors: Object.keys(err.errors || {}) });
  }
  // body-parser errors carry their own status: malformed JSON is a 400, an
  // oversized body is a 413. Reporting them as 500 hides client mistakes.
  if (err && err.status >= 400 && err.status < 500) {
    const message = err.type === "entity.too.large" ? "Request body too large" : "Malformed request body";
    return res.status(err.status).json({ message });
  }
  console.error("Unhandled error:", err.message);
  res.status(500).json({ message: "Something went wrong on the server" });
});

// ---- Startup ----------------------------------------------------------------
async function ensureAdmin() {
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) return;
  const email = process.env.ADMIN_EMAIL.toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD;

  const existing = await User.findOne({ email }).select("+password");
  if (!existing) {
    await User.create({ name: "Campus Admin", email, password: await bcrypt.hash(password, 10), role: "admin" });
    console.log("Initial admin account created from environment variables");
    return;
  }

  // Keeps ADMIN_PASSWORD as the source of truth, so changing it in the host's
  // dashboard is a working recovery path instead of a silent no-op.
  const samePassword = existing.password ? await bcrypt.compare(password, existing.password) : false;
  if (existing.role !== "admin" || !samePassword) {
    existing.role = "admin";
    if (!samePassword) existing.password = await bcrypt.hash(password, 10);
    await existing.save();
    console.log("Admin account updated from environment variables");
  }
}

async function start() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    console.log("Connected to MongoDB");

    await ensureAdmin();

    const port = process.env.PORT || 5000;
    const server = app.listen(port, () => console.log(`Server running on port ${port}`));

    // Render sends SIGTERM on redeploy: close cleanly instead of being killed.
    const shutdown = async signal => {
      console.log(`${signal} received, shutting down`);
      server.close(async () => {
        await mongoose.connection.close();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000).unref();
    };
    ["SIGTERM", "SIGINT"].forEach(sig => process.on(sig, () => shutdown(sig)));
  } catch (err) {
    console.error("Could not start server:", err.message);
    process.exit(1);
  }
}

start();
