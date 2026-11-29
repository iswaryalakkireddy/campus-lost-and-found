const mongoose = require("mongoose");
const itemSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  type: { type: String, enum: ["lost", "found"], required: true },
  category: { type: String, required: true },
  description: { type: String, required: true },
  location: { type: String, required: true },
  date: { type: Date, required: true },
  image: { type: String, default: "" },
  status: { type: String, enum: ["open", "claimed", "returned"], default: "open" },
  postedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });

itemSchema.index({ date: -1 });
itemSchema.index({ postedBy: 1, createdAt: -1 });
itemSchema.index({ type: 1, category: 1 });
module.exports = mongoose.model("Item", itemSchema);
