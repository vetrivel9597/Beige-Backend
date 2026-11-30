const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const User = require("../../models/User");
const Order = require("../../models/Orders");
const Wishlist = require("../../models/whislist");
const AIAnalysis = require("../../models/AIAnalysis");
const SiteAddress = require("../../models/siteAddress");
const CustomerNote = require("../../models/CustomerNoteModel");
const PrivacyRequest = require("../../models/PrivacyRequestModel");
const sendEmail = require("../../utils/sendEmail");


const INACTIVE_DAYS = Number(process.env.CUSTOMER_INACTIVE_DAYS) || 90;
const RESET_LINK_MINUTES = 30;
const EXPORT_LINK_MINUTES = 10;
const ALLOWED_TAGS = ["VIP", "WHOLESALE"];

const EXPORT_DIR = path.join(process.cwd(), "private-exports");

const USER_HIDDEN_FIELDS =
    "-password -passwordResetTokenHash -passwordResetExpires";



const ok = (res, data = {}, message = "Success", code = 200) =>
    res.status(code).json({ status: true, message, ...data });

const fail = (res, message, code = 400) =>
    res.status(code).json({ status: false, message });

const serverError = (res, error, label) => {
    console.error(`${label}:`, error);
    return fail(res, "Something went wrong. Please try again.", 500);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getAdminId = (req) =>
    req.user?._id || req.admin?._id || req.adminId || req.user?.id || null;

const sha256 = (value) =>
    crypto.createHash("sha256").update(value).digest("hex");

const fullName = (user) =>
    [user.username, user.lastname].filter(Boolean).join(" ").trim() || "-";

const createdAtOf = (user) => user.createdAt || user._id.getTimestamp();

const getCutoff = () => new Date(Date.now() - INACTIVE_DAYS * 24 * 60 * 60 * 1000);

const objectIdFromDate = (date) =>
    new mongoose.Types.ObjectId(
        Math.floor(date.getTime() / 1000).toString(16) + "0000000000000000"
    );


const getActivityContext = async () => {
    const cutoff = getCutoff();

    const recentIds = await Order.distinct("userid", {
        orderdate: { $gte: cutoff },
        orderStatus: { $ne: "CANCELLED" },
    });

    return { cutoff, recentIds, boundary: objectIdFromDate(cutoff) };
};

const buildStatusFilter = (status, { recentIds, boundary }) => {
    switch (status) {
        case "BLOCKED":
            return { isBlocked: true };
        case "ACTIVE":
            return {
                isBlocked: { $ne: true },
                $or: [{ _id: { $in: recentIds } }, { _id: { $gte: boundary } }],
            };
        case "INACTIVE":
            return {
                isBlocked: { $ne: true },
                _id: { $nin: recentIds, $lt: boundary },
            };
        default:
            return null;
    }
};

const deriveStatus = (user, lastOrderDate, cutoff) => {
    if (user.isBlocked) return "BLOCKED";

    const lastActivity = [lastOrderDate, createdAtOf(user)]
        .filter(Boolean)
        .map((d) => new Date(d))
        .sort((a, b) => b - a)[0];

    return lastActivity >= cutoff ? "ACTIVE" : "INACTIVE";
};

const ORDER_STATS_GROUP = {
    ordersCount: { $sum: 1 },
    totalSpend: {
        $sum: { $cond: [{ $eq: ["$paymentStatus", "PAID"] }, "$amount", 0] },
    },
    lastOrderDate: { $max: "$orderdate" },
};

const getOrderStats = async (userIds) => {
    const rows = await Order.aggregate([
        { $match: { userid: { $in: userIds }, orderStatus: { $ne: "CANCELLED" } } },
        { $group: { _id: "$userid", ...ORDER_STATS_GROUP } },
    ]);
    return new Map(rows.map((row) => [String(row._id), row]));
};

const getAiCounts = async (userIds) => {
    const rows = await AIAnalysis.aggregate([
        { $match: { userId: { $in: userIds } } },
        { $group: { _id: "$userId", count: { $sum: 1 } } },
    ]);
    return new Map(rows.map((row) => [String(row._id), row.count]));
};

const getSummary = async (context) => {
    const [totalCustomers, blockedCustomers, activeCustomers, inactiveCustomers, spendRows] =
        await Promise.all([
            User.countDocuments({}),
            User.countDocuments(buildStatusFilter("BLOCKED", context)),
            User.countDocuments(buildStatusFilter("ACTIVE", context)),
            User.countDocuments(buildStatusFilter("INACTIVE", context)),
            Order.aggregate([
                { $match: { paymentStatus: "PAID", orderStatus: { $ne: "CANCELLED" } } },
                { $group: { _id: null, total: { $sum: "$amount" } } },
            ]),
        ]);

    return {
        totalCustomers,
        activeCustomers,
        inactiveCustomers,
        blockedCustomers,
        totalSpend: spendRows[0]?.total || 0,
    };
};

const summariseAnalysis = (item) => {
    const source = item.mode === "skin" ? item.analysis : item.makeup;
    return (
        source?.summary ||
        source?.overview ||
        source?.description ||
        (item.recommendedProducts?.length
            ? `${item.recommendedProducts.length} products recommended`
            : "AI analysis completed")
    );
};

const mapAiHistory = (items) =>
    items.map((item) => {
        const source = item.mode === "skin" ? item.analysis : item.makeup;
        const optedIn = item.customerOptedIn === true;

        return {
            _id: item._id,
            type: item.mode === "skin" ? "Skin AI Analysis" : "Makeup Look AI",
            scanType: item.mode,
            createdAt: item.createdAt,
            consentedAt: item.consentedAt,
            result: summariseAnalysis(item),
            customerOptedIn: optedIn,
            // Face images are only exposed when the customer opted in
            image: optedIn ? source?.imageUrl || source?.image || null : null,
        };
    });

const buildAddresses = (user, siteAddresses) => {
    const addresses = [];

    if (user.default_address) {
        addresses.push({
            _id: "default",
            addressType: "Default",
            name: fullName(user),
            address: user.default_address,
            mobile: user.mobile || "",
            isDefault: true,
        });
    }

    (user.other_address || []).forEach((item) => {
        addresses.push({
            _id: item._id,
            addressType: item.addressType || "Other",
            name: [item.firstname, item.lastname].filter(Boolean).join(" "),
            address: item.address,
            mobile: item.mobilenumber,
            isDefault: false,
        });
    });

    siteAddresses.forEach((item) => {
        addresses.push({
            _id: item._id,
            addressType: item.siteName || "Site",
            name: item.siteName || "",
            address: item.address,
            mobile: item.mobile ? String(item.mobile) : "",
            isDefault: false,
        });
    });

    return addresses;
};

const getReviews = async (userId) => {
    const Review = mongoose.models.Review;
    if (!Review) return [];

    return Review.find({ userId }).sort({ createdAt: -1 }).limit(50).lean();
};



exports.getCustomers = async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
        const search = String(req.query.search || "").trim();
        const status = String(req.query.status || "").toUpperCase();

        const context = await getActivityContext();
        const and = [];

        if (search) {
            const regex = new RegExp(escapeRegex(search), "i");
            and.push({
                $or: [
                    { username: regex },
                    { lastname: regex },
                    { email: regex },
                    { mobile: regex },
                    {
                        $expr: {
                            $regexMatch: {
                                input: {
                                    $concat: [
                                        { $ifNull: ["$username", ""] },
                                        " ",
                                        { $ifNull: ["$lastname", ""] },
                                    ],
                                },
                                regex: escapeRegex(search),
                                options: "i",
                            },
                        },
                    },
                ],
            });
        }

        const statusFilter = buildStatusFilter(status, context);
        if (statusFilter) and.push(statusFilter);

        const filter = and.length ? { $and: and } : {};

        const [users, total, summary] = await Promise.all([
            User.find(filter)
                .select(USER_HIDDEN_FIELDS)
                .sort({ _id: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean(),
            User.countDocuments(filter),
            getSummary(context),
        ]);

        const ids = users.map((user) => user._id);
        const [orderStats, aiCounts] = await Promise.all([
            getOrderStats(ids),
            getAiCounts(ids),
        ]);

        const customers = users.map((user) => {
            const stats = orderStats.get(String(user._id)) || {};

            return {
                _id: user._id,
                customerId: String(user._id).slice(-8).toUpperCase(),
                name: fullName(user),
                username: user.username,
                lastname: user.lastname,
                email: user.email,
                mobile: user.mobile,
                createdAt: createdAtOf(user),
                ordersCount: stats.ordersCount || 0,
                totalSpend: stats.totalSpend || 0,
                lastOrderDate: stats.lastOrderDate || null,
                aiScansCount: aiCounts.get(String(user._id)) || 0,
                tags: user.tags || [],
                isBlocked: !!user.isBlocked,
                status: deriveStatus(user, stats.lastOrderDate, context.cutoff),
            };
        });

        return ok(res, { customers, total, page, limit, summary });
    } catch (error) {
        return serverError(res, error, "getCustomers");
    }
};



exports.getCustomerById = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");

        const user = await User.findById(id).select(USER_HIDDEN_FIELDS).lean();
        if (!user) return fail(res, "Customer not found", 404);

        const userId = user._id;
        const cutoff = getCutoff();

        const [orderStats, orders, siteAddresses, aiRows, wishlistRows, reviews, notes] =
            await Promise.all([
                getOrderStats([userId]),
                Order.find({ userid: userId })
                    .sort({ orderdate: -1 })
                    .limit(50)
                    .select("orderId orderdate amount paymentStatus orderStatus")
                    .lean(),
                SiteAddress.find({ userId }).sort({ createdAt: -1 }).lean(),
                AIAnalysis.find({ userId }).sort({ createdAt: -1 }).limit(50).lean(),
                Wishlist.find({ userId })
                    .sort({ createdAt: -1 })
                    .populate("productId", "productname price sellingPrice final_price productimages")
                    .lean(),
                getReviews(userId),
                CustomerNote.find({ userId })
                    .sort({ createdAt: -1 })
                    .populate("createdBy", "name username email")
                    .lean(),
            ]);

        const stats = orderStats.get(String(userId)) || {};
        const aiCount = await AIAnalysis.countDocuments({ userId });

        const wishlist = wishlistRows
            .filter((row) => row.productId) // skip deleted products
            .map((row) => ({
                _id: row._id,
                createdAt: row.createdAt,
                productId: {
                    ...row.productId,
                    price:
                        row.productId.sellingPrice ||
                        row.productId.final_price ||
                        row.productId.price,
                },
            }));

        const customer = {
            ...user,
            name: fullName(user),
            customerId: String(user._id).slice(-8).toUpperCase(),
            createdAt: createdAtOf(user),
            isBlocked: !!user.isBlocked,
            status: deriveStatus(user, stats.lastOrderDate, cutoff),
            tags: user.tags || [],

            ordersCount: stats.ordersCount || 0,
            totalSpend: stats.totalSpend || 0,
            lastOrderDate: stats.lastOrderDate || null,
            aiScansCount: aiCount,
            wishlistCount: wishlist.length,

            orders: orders.map((order) => ({
                _id: order._id,
                orderId: order.orderId,
                createdAt: order.orderdate,
                totalAmount: order.amount,
                paymentStatus: order.paymentStatus,
                orderStatus: order.orderStatus,
            })),
            addresses: buildAddresses(user, siteAddresses),
            aiHistory: mapAiHistory(aiRows),
            wishlist,
            reviews,
            supportNotes: notes.map((item) => ({
                _id: item._id,
                note: item.note,
                createdAt: item.createdAt,
                createdBy:
                    item.createdBy?.name ||
                    item.createdBy?.username ||
                    item.createdBy?.email ||
                    "Admin",
            })),
        };

        return ok(res, { customer });
    } catch (error) {
        return serverError(res, error, "getCustomerById");
    }
};



const setBlocked = (blocked) => async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");

        const user = await User.findByIdAndUpdate(
            id,
            {
                $set: {
                    isBlocked: blocked,
                    blockedAt: blocked ? new Date() : null,
                    blockedBy: blocked ? getAdminId(req) : null,
                },
            },
            { new: true }
        ).select(USER_HIDDEN_FIELDS);

        if (!user) return fail(res, "Customer not found", 404);

        return ok(
            res,
            { isBlocked: user.isBlocked },
            blocked ? "Customer blocked successfully" : "Customer unblocked successfully"
        );
    } catch (error) {
        return serverError(res, error, blocked ? "blockCustomer" : "unblockCustomer");
    }
};

exports.blockCustomer = setBlocked(true);
exports.unblockCustomer = setBlocked(false);



exports.sendResetPasswordLink = async (req, res) => {
    const { id } = req.params;

    try {
        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");

        const user = await User.findById(id).select("email username");
        if (!user) return fail(res, "Customer not found", 404);
        if (!user.email) return fail(res, "Customer has no registered email");

        const token = crypto.randomBytes(32).toString("hex");

        await User.updateOne(
            { _id: id },
            {
                $set: {
                    passwordResetTokenHash: sha256(token),
                    passwordResetExpires: new Date(Date.now() + RESET_LINK_MINUTES * 60 * 1000),
                },
            }
        );

        const link = `${process.env.FRONTEND_URL}/reset-password/${token}`;

        try {
            await sendEmail({
                to: user.email,
                subject: "Reset your password",
                html: `
          <p>Hello ${user.username || "there"},</p>
          <p>Click the link below to reset your password. It expires in ${RESET_LINK_MINUTES} minutes.</p>
          <p><a href="${link}">${link}</a></p>
          <p>If you did not expect this email, you can ignore it.</p>`,
            });
        } catch (mailError) {
            // Do not leave a usable token behind if the email was not sent
            await User.updateOne(
                { _id: id },
                { $set: { passwordResetTokenHash: "", passwordResetExpires: null } }
            );
            console.error("Reset email error:", mailError);
            return fail(res, "Could not send the reset email", 502);
        }

        return ok(res, {}, "Password reset link sent successfully");
    } catch (error) {
        return serverError(res, error, "sendResetPasswordLink");
    }
};


exports.addNote = async (req, res) => {
    try {
        const { id } = req.params;
        const note = String(req.body?.note || "").trim();

        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");
        if (!note) return fail(res, "Note is required");
        if (note.length > 2000) return fail(res, "Note is too long (max 2000 characters)");

        const exists = await User.exists({ _id: id });
        if (!exists) return fail(res, "Customer not found", 404);

        const created = await CustomerNote.create({
            userId: id,
            note,
            createdBy: getAdminId(req),
        });

        return ok(res, { note: created }, "Note added successfully", 201);
    } catch (error) {
        return serverError(res, error, "addNote");
    }
};



exports.updateTags = async (req, res) => {
    try {
        const { id } = req.params;
        const tags = req.body?.tags;

        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");
        if (!Array.isArray(tags)) return fail(res, "Tags must be an array");

        const cleaned = [...new Set(tags.map((tag) => String(tag).toUpperCase()))];
        const invalid = cleaned.filter((tag) => !ALLOWED_TAGS.includes(tag));

        if (invalid.length) {
            return fail(res, `Invalid tag: ${invalid.join(", ")}. Allowed: ${ALLOWED_TAGS.join(", ")}`);
        }

        const user = await User.findByIdAndUpdate(
            id,
            { $set: { tags: cleaned } },
            { new: true }
        ).select("tags");

        if (!user) return fail(res, "Customer not found", 404);

        return ok(res, { tags: user.tags }, "Customer tag updated");
    } catch (error) {
        return serverError(res, error, "updateTags");
    }
};



exports.requestDataExport = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");

        const user = await User.findById(id).select(USER_HIDDEN_FIELDS).lean();
        if (!user) return fail(res, "Customer not found", 404);

        const [orders, wishlist, aiHistory, siteAddresses, reviews] = await Promise.all([
            Order.find({ userid: id }).lean(),
            Wishlist.find({ userId: id }).lean(),
            AIAnalysis.find({ userId: id }).lean(),
            SiteAddress.find({ userId: id }).lean(),
            getReviews(id),
        ]);

        const exportData = {
            exportedAt: new Date().toISOString(),
            profile: user,
            addresses: buildAddresses(user, siteAddresses),
            orders,
            wishlist,
            aiAnalysis: aiHistory,
            reviews,
        };

        console.log('exportData', exportData)
        await fs.promises.mkdir(EXPORT_DIR, { recursive: true });

        const request = await PrivacyRequest.create({
            userId: id,
            type: "EXPORT",
            status: "PENDING",
            requestedBy: getAdminId(req),
        });


        console.log('request-------', request)

        const filePath = path.join(EXPORT_DIR, `${request._id}.json`);
        await fs.promises.writeFile(filePath, JSON.stringify(exportData, null, 2), "utf8");

        const token = crypto.randomBytes(32).toString("hex");

        request.filePath = filePath;
        request.downloadTokenHash = sha256(token);
        request.downloadExpiresAt = new Date(Date.now() + EXPORT_LINK_MINUTES * 60 * 1000);
        request.status = "COMPLETED";
        request.completedAt = new Date();
        await request.save();

        const base = process.env.API_BASE_URL || `${req.protocol}://${req.get("host")}`;
        const downloadUrl = `${base}${req.baseUrl}/customers/privacy/download/${token}`;

        return ok(
            res,
            { downloadUrl, expiresInMinutes: EXPORT_LINK_MINUTES },
            "Customer data export created"
        );
    } catch (error) {
        console.log('Enter the Error ')
        console.log('errorMesssage', error)
        return serverError(res, error, "requestDataExport");
    }
};



exports.downloadExport = async (req, res) => {
    try {
        const request = await PrivacyRequest.findOne({
            type: "EXPORT",
            downloadTokenHash: sha256(String(req.params.token || "")),
            downloadExpiresAt: { $gt: new Date() },
            downloadedAt: null,
        });

        if (!request || !request.filePath || !fs.existsSync(request.filePath)) {
            return fail(res, "This download link is invalid or has expired", 410);
        }

        res.setHeader("Cache-Control", "no-store");

        return res.download(
            request.filePath,
            `customer-data-${request.userId}.json`,
            async (error) => {
                if (error) return;

                // One-time use: mark as used and delete the file
                request.downloadedAt = new Date();
                request.downloadTokenHash = "";
                const file = request.filePath;
                request.filePath = "";
                await request.save();
                fs.promises.unlink(file).catch(() => { });
            }
        );
    } catch (error) {
        return serverError(res, error, "downloadExport");
    }
};



exports.requestAccountDeletion = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return fail(res, "Invalid customer ID");

        const exists = await User.exists({ _id: id });
        if (!exists) return fail(res, "Customer not found", 404);

        const pending = await PrivacyRequest.findOne({
            userId: id,
            type: "DELETE",
            status: "PENDING",
        });

        if (pending) {
            return fail(res, "A deletion request for this customer is already pending", 409);
        }

        const request = await PrivacyRequest.create({
            userId: id,
            type: "DELETE",
            status: "PENDING",
            requestedBy: getAdminId(req),
        });

        return ok(
            res,
            { requestId: request._id },
            "Customer deletion request submitted",
            201
        );
    } catch (error) {
        return serverError(res, error, "requestAccountDeletion");
    }
};