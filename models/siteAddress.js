const mongoose = require("mongoose");

const SiteAddressSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    index: true,
  },
  siteName: {
    type: String,
  },
  siteYear: {
    type: String,
  },
  email: {
    type: String,
  },
  mobile: {
    type: Number,
  },
  address: {
    type: String,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

// module.exports = mongoose.model("siteaddress", SiteAddressSchema);
module.exports =
  mongoose.models.siteaddress ||
  mongoose.model("siteaddress", SiteAddressSchema);
