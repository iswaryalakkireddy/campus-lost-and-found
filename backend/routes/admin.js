const router = require("express").Router();
const User = require("../models/User");
const Item = require("../models/Item");
const Claim = require("../models/Claim");
const { protect, adminOnly } = require("../middleware/auth");
const { wrap } = require("../middleware/asyncHandler");

router.get("/stats", protect, adminOnly, wrap(async (req, res) => {
  // items/lost/found count what is on the public board (returned items are
  // hidden there), and returned/allItems let the UI reconcile the totals.
  const visible = { status: { $ne: "returned" } };
  const [users, items, lost, found, pendingClaims, returned, allItems] = await Promise.all([
    User.countDocuments({ role: "student" }),
    Item.countDocuments(visible),
    Item.countDocuments({ ...visible, type: "lost" }),
    Item.countDocuments({ ...visible, type: "found" }),
    Claim.countDocuments({ status: "pending" }),
    Item.countDocuments({ status: "returned" }),
    Item.countDocuments()
  ]);
  res.json({ users, items, lost, found, pendingClaims, returned, allItems });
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
