const mongoose = require("mongoose");
const count = () => ({ type: Number, default: 0 });

// LOG-20: anonymous daily counts of each step of the AI flow, per module. No customer data.
module.exports = mongoose.model("AIFunnelDay", new mongoose.Schema({
  _id: String, // "YYYY-MM-DD:skin" or "YYYY-MM-DD:look"
  date: { type: String, index: true },
  module: { type: String, enum: ["skin", "look"] },
  started: count(),
  consent: count(),
  capture: count(),
  questions: count(),
  results: count(),
  retakes: count(),
}));
