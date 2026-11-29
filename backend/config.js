const path = require("path");
const fs = require("fs");

// Where uploaded photos live. On a host with ephemeral disk (e.g. Render free
// tier) point UPLOAD_DIR at a mounted persistent disk, otherwise files vanish
// on every redeploy.
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "uploads"));
fs.mkdirSync(uploadDir, { recursive: true });

module.exports = { uploadDir };
