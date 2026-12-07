const mongoose = require("mongoose");

const rule = new mongoose.Schema({
  module: { type: String, enum: ["skin", "look", "both"], default: "skin" },
  condition: { type: String, enum: ["ALWAYS", "PREGNANCY", "SENSITIVITY"], required: true },
  target: { type: String, enum: ["INGREDIENT", "CONTRAINDICATION"], required: true },
  term: { type: String, required: true, maxlength: 100 },
  enabled: { type: Boolean, required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  _id: { type: String, default: "recommendations" },
  rules: { type: [rule], default: [] },
  revision: { type: Number, required: true, default: 1 },
}, { timestamps: true });

module.exports = mongoose.model("AISafetyRules", schema);
