const mongoose = require("mongoose");

const step = new mongoose.Schema({
  role: { type: String, required: true },
  period: { type: String, required: true },
  required: { type: Boolean, required: true },
  count: { type: Number, required: true },
}, { _id: false });

const template = new mongoose.Schema({
  key: { type: String, required: true },
  name: { type: String, required: true },
  skinType: String,
  concern: String,
  size: { type: String, required: true },
  isDefault: Boolean,
  steps: [step],
}, { _id: false });

module.exports = mongoose.model("AIRoutineTemplates", new mongoose.Schema({
  _id: { type: String, default: "skin" },
  revision: { type: Number, default: 1 },
  templates: [template],
}));
