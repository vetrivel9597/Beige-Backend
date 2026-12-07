const mongoose = require("mongoose");

const rule = new mongoose.Schema({
  question: String,
  answer: String,
  concern: String,
  operator: String,
  score: Number,
}, { _id: false });

const skinType = new mongoose.Schema({
  key: { type: String, required: true },
  name: { type: String, required: true },
  description: { type: String, default: "" },
  active: { type: Boolean, required: true },
  rules: { type: [rule], default: [] },
}, { _id: false });

module.exports = mongoose.model("AISkinTypes", new mongoose.Schema({
  _id: { type: String, default: "skin" },
  revision: { type: Number, default: 1 },
  skinTypes: [skinType],
}));
