const mongoose = require("mongoose");

const TaxRateSchema = new mongoose.Schema(
  {
    hsnCode: {
      type: String,
      trim: true,
      default: "",
    },
    name: {
      type: String,
      trim: true,
      default: "",
    },
    gstRate: {
      type: Number,
      default: 18,
      min: 0,
      max: 100,
    },
    cgst: {
      type: Number,
      default: 9,
    },
    sgst: {
      type: Number,
      default: 9,
    },
    igst: {
      type: Number,
      default: 18,
    },
    status: {
      type: String,
      enum: ["ACTIVE", "INACTIVE"],
      default: "ACTIVE",
    },
  },
  { timestamps: true },
);

const ShippingZoneSchema = new mongoose.Schema(
  {
    zoneName: {
      type: String,
      trim: true,
      default: "",
    },
    pincodes: {
      type: String,
      default: "",
    },
    shippingRate: {
      type: Number,
      default: 50,
      min: 0,
    },
    status: {
      type: String,
      enum: ["ACTIVE", "INACTIVE"],
      default: "ACTIVE",
    },
  },
  { timestamps: true },
);

const SettingsSchema = new mongoose.Schema(
  {
    settingsKey: {
      type: String,
      default: "BEIGE",
      unique: true,
      required: true,
    },

    store: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    tax: {
      type: mongoose.Schema.Types.Mixed,
      default: { rates: [] },
    },

    shipping: {
      type: mongoose.Schema.Types.Mixed,
      default: { zones: [] },
    },

    payments: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    integrations: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    policies: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    privacy: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

module.exports =
  mongoose.models.Settings || mongoose.model("Settings", SettingsSchema);
