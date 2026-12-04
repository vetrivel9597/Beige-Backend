const mongoose = require("mongoose");

const BannerSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true,
        trim: true
    },
    desktopImage: {
        type: String,
        required: true
    },
    mobileImage: {
        type: String,
        default: ""
    },
    link: {
        type: String,
        default: ""
    },
    startDate: {
        type: Date,
        default: null
    },
    endDate: {
        type: Date,
        default: null
    },
    displayOrder: {
        type: Number,
        default: 0
    },
    status: {
        type: String,
        enum: ["ACTIVE", "INACTIVE"],
        default: "ACTIVE"
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Admin",
        default: null
    }
}, { timestamps: true });

BannerSchema.index({ displayOrder: 1, createdAt: -1 });

module.exports =
    mongoose.models.Banner ||
    mongoose.model("Banner", BannerSchema);