const mongoose = require("mongoose");

const BlogSchema = new mongoose.Schema({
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
    excerpt: {
        type: String,
        default: ""
    },
    coverImage: {
        type: String,
        default: ""
    },
    content: {
        type: String,
        required: true
    },
    tags: {
        type: [String],
        default: []
    },
    author: {
        type: String,
        default: ""
    },
    seoTitle: {
        type: String,
        default: ""
    },
    seoDescription: {
        type: String,
        default: ""
    },
    seoKeywords: {
        type: [String],
        default: []
    },
    status: {
        type: String,
        enum: ["DRAFT", "PUBLISHED", "SCHEDULED"],
        default: "DRAFT"
    },
    publishAt: {
        type: Date,
        default: null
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
    mongoose.models.Blog ||
    mongoose.model("Blog", BlogSchema);