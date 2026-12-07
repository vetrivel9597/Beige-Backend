const mongoose = require("mongoose");

const category = new mongoose.Schema({
  key: { type: String, required: true },
  name: { type: String, required: true },
  description: { type: String, default: "" },
  coverImage: { type: String, default: "" },
  active: { type: Boolean, required: true },
  months: { type: [Number], default: [] },
}, { _id: false });

module.exports = mongoose.model("AILookCategories", new mongoose.Schema({
  _id: { type: String, default: "look" },
  revision: { type: Number, default: 1 },
  categories: [category],
}));
