const mongoose = require("mongoose");

// Singleton document holding every AI safety rule in priority order (index 0 runs first).
// version 2 rules: { id, name, module, condition, actions, customerMessage, locked, active, updatedBy, updatedAt }.
// Documents without version 2 hold legacy flat rules and are migrated when read (services/aiSafety.loadRuleSet).
const schema = new mongoose.Schema({
  _id: { type: String, default: "recommendations" },
  version: { type: Number, default: 2 },
  rules: { type: [mongoose.Schema.Types.Mixed], default: [] },
  revision: { type: Number, required: true, default: 1 },
}, { timestamps: true });

module.exports = mongoose.model("AISafetyRules", schema);
