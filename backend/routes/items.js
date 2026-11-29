const router = require("express").Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const Item = require("../models/Item");
const Claim = require("../models/Claim");
const { uploadDir } = require("../config");
const { protect } = require("../middleware/auth");
const { wrap } = require("../middleware/asyncHandler");
const { writeLimiter, readLimiter } = require("../middleware/limiters");

const CATEGORIES = ["Electronics", "Books & Notes", "ID & Cards", "Accessories", "Clothing", "Other"];
const STATUSES = ["open", "claimed", "returned"];
// The only moves the app's own workflow allows.
const NEXT_STATUS = { open: ["claimed", "returned"], claimed: ["returned", "open"], returned: [] };

// The stored extension comes from the validated MIME type, never from the
// uploaded filename: otherwise a part declared image/png but named evil.html
// would be written as .html and served as text/html from our own origin.
const MIME_EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" };

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, crypto.randomUUID() + MIME_EXT[file.mimetype])
});
const upload = multer({
  storage,
  limits: {
    fileSize: 3 * 1024 * 1024,
    files: 1,
    fields: 10,
    parts: 11,
    fieldSize: 2000
  },
  fileFilter: (req, file, cb) => {
    if (MIME_EXT[file.mimetype]) return cb(null, true);
    cb(new Error("Only JPG, PNG, WEBP or GIF images are allowed"));
  }
});

// User input is used inside a regex: escape it so "(" or "*" cannot break the
// query (or be used to stall the server).
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const text = (value, max = 200) => String(value || "").trim().slice(0, max);
// A report may be dated today at the latest. Compared against the end of the
// local day so a student east of UTC is not blocked from picking "today".
const endOfToday = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
};

router.get("/", readLimiter, wrap(async (req, res) => {
  const { search, category, location, type, sort } = req.query;
  const filter = { status: { $ne: "returned" } };
  if (type && ["lost", "found"].includes(type)) filter.type = type;
  if (category) filter.category = text(category, 60);
  if (location) filter.location = { $regex: escapeRegex(text(location, 60)), $options: "i" };
  if (search) {
    const safe = escapeRegex(text(search, 100));
    filter.$or = ["title", "description", "location"].map(key => ({ [key]: { $regex: safe, $options: "i" } }));
  }

  const page = Math.min(10000, Math.max(1, parseInt(req.query.page, 10) || 1));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));

  const [items, total] = await Promise.all([
    Item.find(filter).populate("postedBy", "name").sort(sort === "oldest" ? { date: 1 } : { date: -1 })
      .skip((page - 1) * limit).limit(limit),
    Item.countDocuments(filter)
  ]);
  res.set("X-Total-Count", String(total));
  res.json(items);
}));

// Everything the logged-in user has reported, including items already returned.
router.get("/mine", protect, wrap(async (req, res) => {
  const items = await Item.find({ postedBy: req.user._id }).sort({ createdAt: -1 });
  res.json(items);
}));

router.get("/:id", wrap(async (req, res) => {
  const item = await Item.findById(req.params.id).populate("postedBy", "name");
  if (!item) return res.status(404).json({ message: "Item not found" });
  res.json(item);
}));

router.post("/", protect, writeLimiter, upload.single("image"), wrap(async (req, res) => {
  // Multer has already written the file, so every rejection has to remove it or
  // the disk fills with photos nothing references.
  const cleanup = () => { if (req.file) fs.promises.unlink(req.file.path).catch(() => {}); };

  const { title, type, category, description, location, date } = req.body || {};
  if (!title || !type || !category || !description || !location || !date) {
    cleanup();
    return res.status(400).json({ message: "Please fill all required fields" });
  }
  if (!["lost", "found"].includes(type)) {
    cleanup();
    return res.status(400).json({ message: "Type must be lost or found" });
  }
  if (!CATEGORIES.includes(category)) {
    cleanup();
    return res.status(400).json({ message: "Please choose a valid category" });
  }
  const parsedDate = new Date(date);
  if (Number.isNaN(parsedDate.getTime())) {
    cleanup();
    return res.status(400).json({ message: "Please enter a valid date" });
  }
  if (parsedDate > endOfToday()) {
    cleanup();
    return res.status(400).json({ message: "The date cannot be in the future" });
  }

  try {
    const item = await Item.create({
      title: text(title, 120),
      type,
      category,
      description: text(description, 2000),
      location: text(location, 120),
      date: parsedDate,
      image: req.file ? `/uploads/${req.file.filename}` : "",
      postedBy: req.user._id
    });
    res.status(201).json({ message: "Report submitted", item });
  } catch (err) {
    cleanup();
    throw err;
  }
}));

router.put("/:id", protect, writeLimiter, wrap(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) return res.status(404).json({ message: "Item not found" });
  const isOwner = String(item.postedBy) === String(req.user._id);
  const isAdmin = req.user.role === "admin";
  if (!isOwner && !isAdmin) return res.status(403).json({ message: "You cannot edit this report" });

  for (const key of ["title", "category", "description", "location"]) {
    if (req.body[key] === undefined) continue;
    if (key === "category" && !CATEGORIES.includes(req.body.category)) {
      return res.status(400).json({ message: "Please choose a valid category" });
    }
    item[key] = text(req.body[key], key === "description" ? 2000 : 120);
  }

  if (req.body.date !== undefined) {
    const parsed = new Date(req.body.date);
    if (Number.isNaN(parsed.getTime())) return res.status(400).json({ message: "Please enter a valid date" });
    if (parsed > endOfToday()) return res.status(400).json({ message: "The date cannot be in the future" });
    item.date = parsed;
  }

  if (req.body.status !== undefined) {
    const next = req.body.status;
    if (!STATUSES.includes(next)) {
      return res.status(400).json({ message: "Status must be open, claimed or returned" });
    }
    // The owner may close their own report; anything else is an admin decision.
    if (!isAdmin && next !== "returned") {
      return res.status(403).json({ message: "Only an admin can change the status" });
    }
    if (!NEXT_STATUS[item.status].includes(next)) {
      return res.status(409).json({ message: `An item that is ${item.status} cannot become ${next}` });
    }
    item.status = next;
  }

  await item.save();
  res.json({ message: "Report updated", item });
}));

router.delete("/:id", protect, writeLimiter, wrap(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) return res.status(404).json({ message: "Item not found" });
  if (String(item.postedBy) !== String(req.user._id) && req.user.role !== "admin") {
    return res.status(403).json({ message: "You cannot delete this report" });
  }

  // Clean up what would otherwise be orphaned: claims and the uploaded photo.
  await Claim.deleteMany({ item: item._id });
  if (item.image) {
    fs.promises.unlink(path.join(uploadDir, path.basename(item.image))).catch(() => {});
  }
  await item.deleteOne();
  res.json({ message: "Report deleted" });
}));

module.exports = router;
