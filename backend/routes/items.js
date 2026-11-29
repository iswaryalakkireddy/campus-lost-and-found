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

const CATEGORIES = ["Electronics", "Books & Notes", "ID & Cards", "Accessories", "Clothing", "Other"];
const STATUSES = ["open", "claimed", "returned"];

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase())
});
const upload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error("Only JPG, PNG, WEBP or GIF images are allowed"));
  }
});

// User input is used inside a regex: escape it so "(" or "*" cannot break the
// query (or be used to stall the server).
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const text = (value, max = 200) => String(value || "").trim().slice(0, max);

router.get("/", wrap(async (req, res) => {
  const { search, category, location, type, sort } = req.query;
  const filter = { status: { $ne: "returned" } };
  if (type && ["lost", "found"].includes(type)) filter.type = type;
  if (category) filter.category = text(category, 60);
  if (location) filter.location = { $regex: escapeRegex(text(location, 60)), $options: "i" };
  if (search) {
    const safe = escapeRegex(text(search, 100));
    filter.$or = ["title", "description", "location"].map(key => ({ [key]: { $regex: safe, $options: "i" } }));
  }

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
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

router.post("/", protect, upload.single("image"), wrap(async (req, res) => {
  const { title, type, category, description, location, date } = req.body || {};
  if (!title || !type || !category || !description || !location || !date) {
    return res.status(400).json({ message: "Please fill all required fields" });
  }
  if (!["lost", "found"].includes(type)) return res.status(400).json({ message: "Type must be lost or found" });
  if (!CATEGORIES.includes(category)) return res.status(400).json({ message: "Please choose a valid category" });
  const parsedDate = new Date(date);
  if (Number.isNaN(parsedDate.getTime())) return res.status(400).json({ message: "Please enter a valid date" });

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
}));

router.put("/:id", protect, wrap(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) return res.status(404).json({ message: "Item not found" });
  const isOwner = String(item.postedBy) === String(req.user._id);
  if (!isOwner && req.user.role !== "admin") return res.status(403).json({ message: "You cannot edit this report" });

  const allowed = ["title", "category", "description", "location", "date"];
  if (req.user.role === "admin") allowed.push("status");

  for (const key of allowed) {
    if (req.body[key] === undefined) continue;
    if (key === "status" && !STATUSES.includes(req.body.status)) {
      return res.status(400).json({ message: "Status must be open, claimed or returned" });
    }
    if (key === "category" && !CATEGORIES.includes(req.body.category)) {
      return res.status(400).json({ message: "Please choose a valid category" });
    }
    if (key === "date") {
      const parsed = new Date(req.body.date);
      if (Number.isNaN(parsed.getTime())) return res.status(400).json({ message: "Please enter a valid date" });
      item.date = parsed;
      continue;
    }
    item[key] = typeof req.body[key] === "string" ? text(req.body[key], key === "description" ? 2000 : 120) : req.body[key];
  }

  await item.save();
  res.json({ message: "Report updated", item });
}));

router.delete("/:id", protect, wrap(async (req, res) => {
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
