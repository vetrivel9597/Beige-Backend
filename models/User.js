const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
    username: {
        type: String
    },
    lastname: {
        type: String,
        default: ""
    },
    mobile: {
        type: String,
    },
    dailCode: {
        type: String,
    },
    dob: {
        type: String,
        default: ""
    },
    gender: {
        type: String,
        default: ""
    },
    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
    },
    referralCode: {
        type: String,
        uppercase: true,
        trim: true,
        unique: true,
        sparse: true,
    },
    googleId: { type: String, select: false, unique: true, sparse: true },
    password: {
        type: String,
        required: true,
        minlength: 6,
    },

    isBlocked: {
        type: Boolean,
        default: false,
        index: true
    },

    storeCreditPaise: { type: Number, default: 0, min: 0, select: false },

    tags: {
        type: [String],
        enum: ["VIP", "WHOLESALE"],
        default: []
    },
    default_address: {
        type: String,
    },
    other_address: [{
        firstname: { type: String, default: "" },
        lastname: { type: String, default: "" },
        address: { type: String, default: "" },
        mobilenumber: { type: String, default: "" },
        addressType: { type: String, default: "" },
        date: { type: Date, default: Date.now }
    }],
    lastloginIpAddress: {
        type: String,
        default: ""
    },
    blockedAt: { type: Date, default: null },
    blockedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
    authVersion: { type: Number, default: 0 },
    passwordResetTokenHash: { type: String, select: false, index: { sparse: true } },
    passwordResetExpires: { type: Date, select: false },
});

module.exports = mongoose.model("User", UserSchema);
