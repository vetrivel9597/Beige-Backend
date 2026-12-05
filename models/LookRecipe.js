const mongoose = require("mongoose");

const StepSchema = new mongoose.Schema({
  title: { type: String, required: true, maxlength: 100, trim: true },
  instruction: { type: String, required: true, maxlength: 600, trim: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
});

const LookRecipeSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  slug: { type: String, required: true, unique: true, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
  enabled: { type: Boolean, default: false, index: true },
  steps: {
    type: [StepSchema],
    validate: (steps) => steps.length >= 1 && steps.length <= 12,
  },
}, { timestamps: true });

module.exports = mongoose.model("LookRecipe", LookRecipeSchema);
