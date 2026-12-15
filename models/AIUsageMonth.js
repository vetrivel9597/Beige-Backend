const mongoose = require("mongoose");
const count = () => ({ type: Number, default: 0 });

module.exports = mongoose.model("AIUsageMonth", new mongoose.Schema({
  _id: String,
  requests: count(),
  advisorRequests: count(),
  skin: count(),
  look: count(),
  succeeded: count(),
  failed: count(),
  inputTokens: count(),
  outputTokens: count(),
  estimatedPaise: count(),
  alert80SentAt: Date,
  alert100SentAt: Date,
  alert80ClaimedAt: Date,
  alert100ClaimedAt: Date,
}));
