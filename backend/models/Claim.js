const mongoose = require("mongoose");
const claimSchema = new mongoose.Schema({
  item: { type: mongoose.Schema.Types.ObjectId, ref: "Item", required: true },
  claimant: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  message: { type: String, required: true },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" }
}, { timestamps: true });

// Partial unique index: one pending-or-approved claim per user per item, while
// still allowing any number of rejected ones (so a user may claim again later).
claimSchema.index(
  { item: 1, claimant: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["pending", "approved"] } } }
);
claimSchema.index({ claimant: 1, createdAt: -1 });
claimSchema.index({ createdAt: -1 });
module.exports = mongoose.model("Claim", claimSchema);
