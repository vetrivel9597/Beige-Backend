const mongoose = require("mongoose");

module.exports = mongoose.model("AIQuestionBank", new mongoose.Schema({
  _id: { type: String, enum: ["skin", "look"] },
  revision: { type: Number, default: 1 },
  maximum: { type: Number, required: true },
  questions: { type: [mongoose.Schema.Types.Mixed], required: true },
}));
