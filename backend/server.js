require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const path = require("path");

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

// Render/Heroku sit behind a proxy: needed for correct client IPs (rate limiting).
app.set("trust proxy", 1);

app.use(cors());
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use("/uploads", express.static(uploadDir, { maxAge: "7d" }));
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

// Any other GET -> single page app.
app.get("*", (req, res) => res.sendFile(indexHtml));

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
  console.error("Unhandled error:", err);
  res.status(500).json({ message: "Something went wrong on the server" });
});

// ---- Startup ----------------------------------------------------------------
async function start() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    console.log("Connected to MongoDB");

    if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
      const bcrypt = require("bcryptjs");
      const email = process.env.ADMIN_EMAIL.toLowerCase().trim();
      if (!(await User.findOne({ email }))) {
        const password = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
        await User.create({ name: "Campus Admin", email, password, role: "admin" });
        console.log("Initial admin account created from environment variables");
      }
    }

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
