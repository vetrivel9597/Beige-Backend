const mongoose = require("mongoose");

const LandingSectionSchema = new mongoose.Schema({
    sectionKey: {
        type: String,
        required: true,
        trim: true
    },
    title: {
        type: String,
        default: ""
    },
    subtitle: {
        type: String,
        default: ""
    },
    description: {
        type: String,
        default: ""
    },
    image: {
        type: String,
        default: ""
    },
    mobileImage: {
        type: String,
        default: ""
    },
    link: {
        type: String,
        default: ""
    },
    buttonText: {
        type: String,
        default: ""
    },
    enabled: {
        type: Boolean,
        default: true
    },
    displayOrder: {
        type: Number,
        default: 0
    },
    settings: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    }
});

const LandingPageSchema = new mongoose.Schema({
    pageKey: {
        type: String,
        default: "HOME",
        unique: true
    },
    sections: {
        type: [LandingSectionSchema],
        default: []
    },
    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Admin",
        default: null
    }
}, { timestamps: true });

module.exports =
    mongoose.models.LandingPage ||
    mongoose.model("LandingPage", LandingPageSchema);