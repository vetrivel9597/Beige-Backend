const customerPasswordReset = require("../services/customerPasswordReset");

const User = require("../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const nodemailer = require("nodemailer");
const CryptoJS = require("crypto-js");
const googleClient = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID
);
const transporter = require("../config/transporter");
const OTP = require("../models/Otp");
const GoogleSignInUse = require("../models/GoogleSignInUse");
const Token = require("../models/authToken");
const Referral = require("../models/Referral");
const ReferralSettings = require("../models/RefferalSetting");

const generateToken = async (user) => {
    const token = jwt.sign(
        {
            userId: user._id,
            email: user.email,
            authVersion: user.authVersion || 0
        },
        process.env.JWT_SECRET,
        {
            expiresIn: "24h",
            jwtid: crypto.randomUUID()
        }
    );

    await Token.findOneAndUpdate(
        { token },
        { token, userId: user._id },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return token;
};


exports.register = async (req, res) => {
    try {

        const { name, email, password, otp } =
            req.body?.data || req.body || {};

        if (typeof email !== "string") {
            return res.status(400).json({
                success: false,
                message: "Email is required"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            return res.status(400).json({
                success: false,
                message: "Invalid email address"
            });
        }

        const existingUser = await User.findOne({
            email: normalizedEmail
        });

        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: "Email already registered. Please login."
            });
        }


        if (!name || !password) {
            return res.status(400).json({
                success: false,
                message: "Name and password are required"
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 8 characters"
            });
        }

        const otpCode = crypto
            .randomInt(100000, 1000000)
            .toString();

        await OTP.findOneAndUpdate(
            { email: normalizedEmail, type: "register" },
            {
                $set: {
                    email: normalizedEmail,
                    otp: otpCode,
                    type: "register",
                    attempts: 0,
                    createdAt: new Date()
                }
            },
            {
                upsert: true,
                new: true
            }
        );

        await transporter.sendMail({
            from: process.env.SMTP_FROM,
            to: normalizedEmail,
            subject: "Beige Email Verification",
            html: `
                    <div style="font-family: Arial, sans-serif;">
                        <h2>Welcome to Beige!</h2>
                        <p>Your email verification OTP is:</p>
                        <h1 style="letter-spacing: 5px;">${otpCode}</h1>
                        <p>This OTP is valid for 5 minutes.</p>
                    </div>
                `
        });

        return res.status(200).json({
            success: true,
            message: "OTP sent successfully to your email",

            registrationData: {
                name,
                email,
                password
            }
        });

    } catch (error) {
        console.error("Register Error:", error);

        if (error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "Email already registered"
            });
        }

        return res.status(500).json({
            success: false,
            message: "Registration failed"
        });
    }
};




async function consumeOTP(email, type, code, authVersion) {
    const filter = {
        email, type,
        createdAt: { $gt: new Date(Date.now() - 5 * 60 * 1000) },
        attempts: { $lt: 5 },
    };
    if (authVersion !== undefined) filter.authVersion = authVersion;
    const attempted = await OTP.findOneAndUpdate(filter, { $inc: { attempts: 1 } }, { new: true });
    if (!attempted || attempted.otp !== code) return false;
    const consumed = await OTP.deleteOne({ _id: attempted._id, createdAt: attempted.createdAt, otp: code, type });
    return Boolean(consumed.deletedCount);
}

exports.verifyOTP = async (req, res) => {
    try {
        const { name, password, email, otp, type, referralCode } =
            req.body?.data || req.body || {};

        if (typeof email !== "string" || !/^\d{6}$/.test(String(otp || ""))) {
            return res.status(400).json({ success: false, message: "Enter your email and six-digit verification code." });
        }
        const normalizedEmail = email.trim().toLowerCase();
        const code = String(otp);


        if (type === "register") {


            if (!email || !otp || !type) {
                return res.status(400).json({
                    success: false,
                    message: "Email, OTP and type are required"
                });
            }



            if (!name || !password) {
                return res.status(400).json({
                    success: false,
                    message: "Name and password are required"
                });
            }

            if (typeof name !== "string" || !name.trim() || typeof password !== "string" ||
                password.length < 8 || Buffer.byteLength(password) > 72) {
                return res.status(400).json({ success: false, message: "Enter valid registration details." });
            }

            // Check duplicate email again
            const existingUser = await User.findOne({
                email: normalizedEmail
            });

            if (existingUser) {

                return res.status(409).json({
                    success: false,
                    message: "Email already registered. Please login."
                });
            }

            const normalizedReferralCode = String(referralCode || "").trim().toUpperCase();
            let referrer = null;
            if (normalizedReferralCode) {
                const referralSettings = await ReferralSettings.findOne().select("isEnabled maxReferralsPerUser").lean();
                if (!referralSettings?.isEnabled) {
                    return res.status(400).json({ success: false, message: "The referral program is not currently active." });
                }
                referrer = await User.findOne({ referralCode: normalizedReferralCode }).select("_id email");
                if (!referrer) {
                    return res.status(400).json({ success: false, message: "That referral code is invalid." });
                }
                if (referrer.email === normalizedEmail) {
                    return res.status(400).json({ success: false, message: "You cannot use your own referral code." });
                }
                if (referralSettings.maxReferralsPerUser) {
                    const referralCount = await Referral.countDocuments({ referrer: referrer._id });
                    if (referralCount >= referralSettings.maxReferralsPerUser) {
                        return res.status(400).json({ success: false, message: "This referral code has reached its usage limit." });
                    }
                }
            }



            if (!(await consumeOTP(normalizedEmail, "register", code))) {
                return res.status(400).json({ success: false, message: "Invalid or expired verification code. Request a new code." });
            }
            const hashedPassword = await bcrypt.hash(password, 12);

            const user = await User.create({
                username: name.trim(),
                email: normalizedEmail,
                password: hashedPassword
            });

            if (referrer) {
                await Referral.create({
                    referrer: referrer._id,
                    referee: user._id,
                    referralCode: normalizedReferralCode,
                    status: "PENDING",
                    rewardAmount: 0,
                });
            }

            const token = await generateToken(user);

            return res.status(201).json({
                success: true,
                message: "Email verified and registration successful",
                token,
                user: {
                    id: user._id,
                    name: user.username,
                    email: user.email
                }
            });
        }


        if (type === "login") {


            const user = await User.findOne({ email: normalizedEmail, isBlocked: { $ne: true } });
            if (!user || !(await consumeOTP(normalizedEmail, "login", code, user.authVersion || 0))) {
                return res.status(400).json({ success: false, message: "Invalid or expired verification code. Request a new code." });
            }

            const token = await generateToken(user);

            // return res.status(200).json({
            //     success: true,
            //     message: "Login successful",
            //     token,
            //     user: {
            //         id: user._id,
            //         name: user.username,
            //         email: user.email,
            //         address: user.other_address?.[0]?.address || ""
            //     },

            // });

            return res.status(200).json({
                success: true,
                message: "Login successful",
                token,
                user: {
                    id: user._id,
                    name: [user.username, user.lastname].filter(Boolean).join(" "),
                    username: user.username,
                    lastname: user.lastname,
                    email: user.email,
                    mobile: user.mobile || "",
                    dailCode: user.dailCode || "",
                    dob: user.dob || "",
                    gender: user.gender || "",
                    default_address: user.default_address || "",
                    address: user.default_address || user.other_address?.[0]?.address || "",
                    other_address: user.other_address || [],
                },
            });

        }

        return res.status(400).json({
            success: false,
            message: "Invalid verification type"
        });

    } catch (error) {
        console.error("Verify OTP Error:", error);

        return res.status(500).json({
            success: false,
            message: "OTP verification failed"
        });
    }
};




exports.resendOTP = async (req, res, next) => {
    try {
        const { email, type } = req.body?.data || req.body || {};
        if (typeof email !== "string" || !["register", "login"].includes(type)) {
            return res.status(400).json({ success: false, message: "Restart email verification to request a code." });
        }
        const normalizedEmail = email.trim().toLowerCase();
        const otpCode = crypto.randomInt(100000, 1000000).toString();
        const record = await OTP.findOneAndUpdate({
            email: normalizedEmail, type,
            createdAt: { $gt: new Date(Date.now() - 5 * 60 * 1000), $lte: new Date(Date.now() - 30000) },
        }, { $set: { otp: otpCode, attempts: 0, createdAt: new Date() } });
        if (!record) {
            return res.status(429).json({ success: false, message: "Wait before resending, or restart sign-in if the code expired." });
        }
        await transporter.sendMail({
            from: process.env.SMTP_FROM, to: normalizedEmail,
            subject: "Beige verification code",
            text: `Your Beige verification code is ${otpCode}. It expires in five minutes.`,
        });
        return res.json({ success: true, message: "New verification code sent." });
    } catch (error) { return next(error); }
};

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body?.data || req.body || {};

        if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required"
            });
        }

        if (!process.env.PASSWORD_SECRET) {
            throw new Error("PASSWORD_SECRET is missing");
        }

        const normalizedEmail = email.trim().toLowerCase();

        const user = await User.findOne({
            email: normalizedEmail
        });

        if (!user || user.isBlocked || typeof user.password !== "string") {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }

        const isMatch = user.password.startsWith("$2")
            ? await bcrypt.compare(password, user.password)
            : CryptoJS.SHA256(password + process.env.PASSWORD_SECRET).toString() === user.password;

        if (!isMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }

        // Generate OTP
        const otpCode = crypto
            .randomInt(100000, 1000000)
            .toString();

        await OTP.findOneAndUpdate(
            { email: normalizedEmail, type: "login" },
            {
                $set: {
                    email: normalizedEmail,
                    otp: otpCode,
                    type: "login",
                    authVersion: user.authVersion || 0,
                    attempts: 0,
                    createdAt: new Date()
                }
            },
            {
                upsert: true,
                new: true
            }
        );

        // Send OTP email
        await transporter.sendMail({
            from: process.env.SMTP_FROM,
            to: normalizedEmail,
            subject: "Beige Login Verification",
            html: `
                <div style="font-family: Arial, sans-serif;">
                    <h2>Welcome back to Beige!</h2>
                    <p>Your login verification OTP is:</p>
                    <h1 style="letter-spacing: 5px;">${otpCode}</h1>
                    <p>This OTP is valid for 5 minutes.</p>
                </div>
            `
        });

        return res.status(200).json({
            success: true,
            message: "Login OTP sent successfully to your email",
            email: normalizedEmail,
            type: "login"
        });

    } catch (error) {
        console.error("Login Error:", error);

        return res.status(500).json({
            success: false,
            message: "Login failed"
        });
    }
};






const googleAudience = "beige-google-sign-in";
const googleChallengeLifetime = 600;

exports.googleChallenge = (req, res) => {
    res.set("Cache-Control", "no-store");
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return res.json({ success: true, enabled: false });
    const nonce = crypto.randomBytes(32).toString("base64url");
    const challenge = jwt.sign({ nonce }, process.env.JWT_SECRET, {
        audience: googleAudience,
        expiresIn: googleChallengeLifetime,
    });
    return res.json({ success: true, enabled: true, clientId, nonce, challenge });
};

exports.googleLogin = async (req, res, next) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return res.status(503).json({ success: false, message: "Google sign-in is unavailable." });

    const { credential, challenge } = req.body?.data || req.body || {};
    if (typeof credential !== "string" || credential.length > 15000 || typeof challenge !== "string" || challenge.length > 1500) {
        return res.status(400).json({ success: false, message: "A valid Google credential and sign-in challenge are required." });
    }

    let payload;
    let state;
    try {
        state = jwt.verify(challenge, process.env.JWT_SECRET, { audience: googleAudience });
        const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: clientId });
        payload = ticket.getPayload();
    } catch {
        return res.status(401).json({ success: false, message: "Google sign-in could not be verified. Try again." });
    }
    if (typeof state.nonce !== "string" || payload?.nonce !== state.nonce ||
        typeof payload.sub !== "string" || !payload.sub || typeof payload.email !== "string" ||
        payload.email_verified !== true) {
        return res.status(401).json({ success: false, message: "Google sign-in could not be verified. Try again." });
    }

    const email = payload.email.trim().toLowerCase();
    const authoritative = email.endsWith("@gmail.com") || (typeof payload.hd === "string" && payload.hd.length > 0);
    if (!authoritative) {
        return res.status(403).json({ success: false, message: "Use Beige email verification for this address." });
    }

    try {
        const used = crypto.createHash("sha256").update(state.nonce).digest("hex");
        try {
            await GoogleSignInUse.create({ _id: used, expiresAt: new Date(state.exp * 1000) });
        } catch (error) {
            if (error.code === 11000) {
                return res.status(401).json({ success: false, message: "This Google sign-in was used. Reload and try again." });
            }
            throw error;
        }

        let user = await User.findOne({ googleId: payload.sub }).select("+googleId");
        if (user && user.email !== email) {
            return res.status(409).json({ success: false, message: "Use your original Beige email to recover this account." });
        }
        if (!user) {
            const accounts = await User.find({ email }).select("+googleId").limit(2);
            if (accounts.length > 1 || accounts[0]?.googleId) {
                return res.status(409).json({ success: false, message: "Use Beige email verification to access this account." });
            }
            const existing = accounts[0];
            if (existing) {
                if (existing.isBlocked) return res.status(403).json({ success: false, message: "This account is unavailable." });
                user = await User.findOneAndUpdate(
                    { _id: existing._id, googleId: { $exists: false }, isBlocked: { $ne: true } },
                    { $set: { googleId: payload.sub } }, { new: true }
                );
            } else {
                const username = String(payload.given_name || payload.name || email.split("@")[0]).trim().slice(0, 120);
                const password = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12);
                user = await User.findOneAndUpdate(
                    { googleId: payload.sub },
                    { $setOnInsert: { email, username, password, googleId: payload.sub } },
                    { upsert: true, new: true, runValidators: true }
                );
            }
        }
        if (!user || user.isBlocked || user.email !== email) {
            return res.status(403).json({ success: false, message: "This account is unavailable." });
        }
        const token = await generateToken(user);
        const { _id, username, lastname, mobile, default_address, other_address } = user;
        return res.set("Cache-Control", "no-store").json({
            success: true, token,
            user: { id: _id, name: [username, lastname].filter(Boolean).join(" "), username, lastname, email, mobile, default_address, other_address },
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ success: false, message: "Account sign-in changed. Retry with a new Google sign-in." });
        }
        return next(error);
    }
};

exports.forgotPassword = async (req, res, next) => {
    try {
        const { email } = req.body?.data || req.body || {};
        if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            return res.status(400).json({ success: false, message: "Enter a valid email address." });
        }
        const user = await User.findOne({ email: email.trim().toLowerCase(), isBlocked: { $ne: true } }).select("email");
        if (user) await customerPasswordReset.sendPasswordReset(user);
        return res.json({ success: true, message: "If an account exists for this email, a reset link has been sent." });
    } catch (error) { return next(error); }
};

exports.resetPassword = async (req, res, next) => {
    try {
        const { token, password } = req.body?.data || req.body || {};
        if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72 ||
            /\s/.test(password) || !/[A-Z]/.test(password) || !/[a-z]/.test(password) ||
            !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
            return res.status(400).json({ success: false, message: "Use at least 8 characters with upper and lower case letters, a number and a symbol." });
        }
        if (!(await customerPasswordReset.resetPassword(token, password))) {
            return res.status(400).json({ success: false, message: "This reset link has expired or has already been used." });
        }
        return res.json({ success: true, message: "Password updated successfully. Please sign in." });
    } catch (error) { return next(error); }
};
