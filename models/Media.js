const mongoose = require("mongoose");

const MediaSchema = new mongoose.Schema({
    fileName: {
        type: String,
        required: true
    },
    url: {
        type: String,
        required: true
    },
    publicId: {
        type: String,
        default: ""
    },
    mimeType: {
        type: String,
        default: ""
    },
    size: {
        type: Number,
        default: 0
    },
    altText: {
        type: String,
        default: ""
    },
    folder: {
        type: String,
        default: "cms"
    },
    uploadedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Admin",
        default: null
    }
}, { timestamps: true });

module.exports =
    mongoose.models.Media ||
    mongoose.model("Media", MediaSchema);