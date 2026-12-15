const { Schema, model } = require("mongoose");

const label = new Schema({
  skinType: String,
  monk: Number,
  concerns: [{ _id: false, key: String, severity: String }],
  reviewer: Schema.Types.ObjectId,
  submittedAt: Date,
}, { _id: false });

module.exports = model("AIDermAudit", new Schema({
  concerns: [{ _id: false, key: String, name: String }],
  skinTypes: [{ _id: false, key: String, name: String }],
  cases: [{ scan: { type: Schema.Types.ObjectId, ref: "AIAnalysis" }, label }],
}, { timestamps: true }));
