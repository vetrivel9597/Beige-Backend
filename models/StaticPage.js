const mongoose = require("mongoose");

const StaticPageSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true,
        trim: true
    },
    slug: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },
    pageType: {
        type: String,
        default: ""
    },
    content: {
        type: String,
        required: true
    },
    seoTitle: {
        type: String,
        default: ""
    },
    seoDescription: {
        type: String,
        default: ""
    },
    status: {
        type: String,
        enum: ["DRAFT", "PUBLISHED"],
        default: "DRAFT"
    },
    publishedAt: {
        type: Date,
        default: null
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Admin",
        default: null
    }
}, { timestamps: true });

module.exports =
    mongoose.models.StaticPage ||
    mongoose.model("StaticPage", StaticPageSchema);