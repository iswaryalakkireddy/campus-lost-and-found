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
  res.json(await Item.find().populate("postedBy", "name email").sort({ createdAt: -1 }));
}));

module.exports = router;
