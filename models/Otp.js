const mongoose = require('mongoose');

const OtpSchema = new mongoose.Schema({
    email: {
        type: String
    },
    mobile: {
        type: String,
        // default: "+91",
    },
    otp: {
        type: String,
    },
    type: { type: String, enum: ["register", "login"] },
    attempts: { type: Number, default: 0 },
    authVersion: { type: Number, default: 0 },
    createdAt: {
        type: Date,
        default: Date.now
    }

});

module.exports = mongoose.model("OTP", OtpSchema);
