const router = require("express").Router();
const User = require("../models/User");
const Item = require("../models/Item");
const Claim = require("../models/Claim");
const { protect, adminOnly } = require("../middleware/auth");
const { wrap } = require("../middleware/asyncHandler");

router.get("/stats", protect, adminOnly, wrap(async (req, res) => {
  const [users, items, lost, found, pendingClaims, returned] = await Promise.all([
    User.countDocuments({ role: "student" }),
    Item.countDocuments(),
    Item.countDocuments({ type: "lost" }),
    Item.countDocuments({ type: "found" }),
    Claim.countDocuments({ status: "pending" }),
    Item.countDocuments({ status: "returned" })
  ]);
  res.json({ users, items, lost, found, pendingClaims, returned });
}));

router.get("/items", protect, adminOnly, wrap(async (req, res) => {
  const page = Math.min(10000, Math.max(1, parseInt(req.query.page, 10) || 1));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const [items, total] = await Promise.all([
    Item.find().populate("postedBy", "name email").sort({ createdAt: -1 })
      .skip((page - 1) * limit).limit(limit),
    Item.countDocuments()
  ]);
  res.set("X-Total-Count", String(total));
  res.json(items);
}));

module.exports = router;
