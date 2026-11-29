const router = require("express").Router();
const Claim = require("../models/Claim");
const Item = require("../models/Item");
const { protect, adminOnly } = require("../middleware/auth");
const { wrap } = require("../middleware/asyncHandler");
const { writeLimiter } = require("../middleware/limiters");

router.post("/", protect, writeLimiter, wrap(async (req, res) => {
  const { itemId, message } = req.body || {};
  if (!itemId || !message) return res.status(400).json({ message: "Item and claim explanation are required" });
  const item = await Item.findById(itemId);
  if (!item) return res.status(404).json({ message: "Item not found" });
  if (String(item.postedBy) === String(req.user._id)) {
    return res.status(403).json({ message: "You cannot claim your own report" });
  }
  if (item.status !== "open") {
    return res.status(409).json({ message: "This item is no longer available to claim" });
  }
  // Pending *and* approved claims block a second one, so a user cannot re-claim
  // an item that was already handed to them.
  const existing = await Claim.findOne({ item: itemId, claimant: req.user._id, status: { $in: ["pending", "approved"] } });
  if (existing) {
    return res.status(409).json({ message: existing.status === "approved" ? "Your claim for this item was already approved" : "You already have a pending claim for this item" });
  }

  try {
    const claim = await Claim.create({ item: itemId, claimant: req.user._id, message: String(message).trim().slice(0, 1000) });
    return res.status(201).json({ message: "Claim submitted", claim });
  } catch (err) {
    // The partial unique index is the real guard against a double submit that
    // slipped past the check above.
    if (err && err.code === 11000) return res.status(409).json({ message: "You already have a claim for this item" });
    throw err;
  }
}));

router.get("/mine", protect, wrap(async (req, res) => {
  const claims = await Claim.find({ claimant: req.user._id }).populate("item").sort({ createdAt: -1 });
  res.json(claims);
}));

router.get("/", protect, adminOnly, wrap(async (req, res) => {
  const page = Math.min(10000, Math.max(1, parseInt(req.query.page, 10) || 1));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const [claims, total] = await Promise.all([
    Claim.find().populate("item").populate("claimant", "name email").sort({ createdAt: -1 })
      .skip((page - 1) * limit).limit(limit),
    Claim.countDocuments()
  ]);
  res.set("X-Total-Count", String(total));
  res.json(claims);
}));

router.patch("/:id", protect, adminOnly, writeLimiter, wrap(async (req, res) => {
  const { status } = req.body || {};
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ message: "Status must be approved or rejected" });
  }
  const claim = await Claim.findById(req.params.id);
  if (!claim) return res.status(404).json({ message: "Claim not found" });
  if (claim.status === status) return res.status(409).json({ message: `This claim is already ${status}` });

  if (status === "approved") {
    // Only an item that is still open can be awarded. The conditional update
    // makes two admins approving two claims at once impossible.
    const item = await Item.findOneAndUpdate({ _id: claim.item, status: "open" }, { status: "claimed" }, { new: true });
    if (!item) return res.status(409).json({ message: "This item is no longer open, so the claim cannot be approved" });

    // Compare-and-set on the claim itself: if another admin changed it while we
    // were working, undo the item change instead of leaving it claimed with no
    // approved claim.
    const saved = await Claim.findOneAndUpdate(
      { _id: claim._id, status: "pending" },
      { status: "approved" },
      { new: true }
    );
    if (!saved) {
      await Item.updateOne({ _id: claim.item, status: "claimed" }, { status: "open" });
      return res.status(409).json({ message: "This claim was changed by another admin. Please refresh." });
    }

    // Everyone else waiting on this item is told no.
    await Claim.updateMany({ item: claim.item, _id: { $ne: claim._id }, status: "pending" }, { status: "rejected" });
    return res.json({ message: "Claim approved", claim: saved });
  }

  // Rejecting: if this claim had already been approved, put the item back in
  // circulation (unless another approved claim holds it) and give the other
  // claimants their chance again.
  if (claim.status === "approved") {
    const other = await Claim.findOne({ item: claim.item, _id: { $ne: claim._id }, status: "approved" });
    if (!other) {
      await Item.updateOne({ _id: claim.item, status: "claimed" }, { status: "open" });
      await Claim.updateMany({ item: claim.item, _id: { $ne: claim._id }, status: "rejected" }, { status: "pending" });
    }
  }

  const saved = await Claim.findOneAndUpdate({ _id: claim._id }, { status: "rejected" }, { new: true });
  res.json({ message: "Claim rejected", claim: saved });
}));

module.exports = router;
