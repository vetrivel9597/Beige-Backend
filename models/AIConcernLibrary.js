const mongoose = require("mongoose");

const band = new mongoose.Schema({
  minimum: { type: Number, required: true },
  text: { type: String, default: "" },
}, { _id: false });

const concern = new mongoose.Schema({
  key: { type: String, required: true },
  name: { type: String, required: true },
  explanation: { type: String, default: "" },
  icon: { type: String, default: "" },
  active: { type: Boolean, required: true },
  ingredients: { type: [String], default: [] },
  bands: { type: [band], required: true },
  referralThreshold: { type: Number, default: null },
}, { _id: false });

module.exports = mongoose.model("AIConcernLibrary", new mongoose.Schema({
  _id: { type: String, default: "skin" },
  revision: { type: Number, default: 1 },
  concerns: [concern],
}));
