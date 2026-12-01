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

// Keep exports beside the backend regardless of the process launch directory.
const EXPORT_DIR = path.join(__dirname, "../../private-exports");

const USER_HIDDEN_FIELDS =
    "-password -passwordResetTokenHash -passwordResetExpires";

const isValidObjectId = (id) =>
    mongoose.Types.ObjectId.isValid(id);

const escapeRegex = (value) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getAdminId = (req) => {
    const id =
        req.user?._id ||
        req.admin?._id ||
        req.adminId ||
        req.user?.id ||
        null;

    return isValidObjectId(id) ? id : null;
};

const sha256 = (value) =>
    crypto.createHash("sha256").update(value).digest("hex");

const fullName = (user) =>
    [user.username, user.lastname].filter(Boolean).join(" ").trim() || "-";

const createdAtOf = (user) =>
    user.createdAt || user._id.getTimestamp();

const getCutoff = () =>
    new Date(Date.now() - INACTIVE_DAYS * 24 * 60 * 60 * 1000);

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
        .map((date) => new Date(date))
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
        {
            $match: {
                userid: { $in: userIds },
                orderStatus: { $ne: "CANCELLED" },
            },
        },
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
    const [
        totalCustomers,
        blockedCustomers,
        activeCustomers,
        inactiveCustomers,
        spendRows,
    ] = await Promise.all([
        User.countDocuments({}),
        User.countDocuments(buildStatusFilter("BLOCKED", context)),
        User.countDocuments(buildStatusFilter("ACTIVE", context)),
        User.countDocuments(buildStatusFilter("INACTIVE", context)),
        Order.aggregate([
            {
                $match: {
                    paymentStatus: "PAID",
                    orderStatus: { $ne: "CANCELLED" },
                },
            },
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
        const limit = Math.min(
            Math.max(parseInt(req.query.limit, 10) || 10, 1),
            100
        );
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

        return res.status(200).json({
            status: true,
            message: "Customers fetched successfully",
            data: {
                customers,
                total,
                page,
                limit,
                summary,
            },
        });
    } catch (error) {
        console.error("GET CUSTOMERS ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to fetch customers",
        });
    }
};

exports.getCustomerById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

        const user = await User.findById(id).select(USER_HIDDEN_FIELDS).lean();

        if (!user) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        const userId = user._id;
        const cutoff = getCutoff();

        const [
            orderStats,
            orders,
            siteAddresses,
            aiRows,
            wishlistRows,
            reviews,
            notes,
        ] = await Promise.all([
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
                .populate(
                    "productId",
                    "productname price sellingPrice final_price productimages"
                )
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

        return res.status(200).json({
            status: true,
            message: "Customer fetched successfully",
            data: customer,
        });
    } catch (error) {
        console.error("GET SINGLE CUSTOMER ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to fetch customer",
        });
    }
};

const updateBlockStatus = async (req, res, blocked) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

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

        if (!user) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        return res.status(200).json({
            status: true,
            message: blocked
                ? "Customer blocked successfully"
                : "Customer unblocked successfully",
            data: { isBlocked: user.isBlocked },
        });
    } catch (error) {
        console.error(
            blocked ? "BLOCK CUSTOMER ERROR:" : "UNBLOCK CUSTOMER ERROR:",
            error
        );

        return res.status(500).json({
            status: false,
            message:
                error.message ||
                (blocked ? "Failed to block customer" : "Failed to unblock customer"),
        });
    }
};

exports.blockCustomer = (req, res) => updateBlockStatus(req, res, true);

exports.unblockCustomer = (req, res) => updateBlockStatus(req, res, false);

exports.sendResetPasswordLink = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

        const user = await User.findById(id).select("email username");

        if (!user) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        if (!user.email) {
            return res.status(400).json({
                status: false,
                message: "Customer has no registered email",
            });
        }

        const token = crypto.randomBytes(32).toString("hex");

        await User.updateOne(
            { _id: id },
            {
                $set: {
                    passwordResetTokenHash: sha256(token),
                    passwordResetExpires: new Date(
                        Date.now() + RESET_LINK_MINUTES * 60 * 1000
                    ),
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

            console.error("RESET PASSWORD EMAIL ERROR:", mailError);

            return res.status(502).json({
                status: false,
                message: "Could not send the reset email",
            });
        }

        return res.status(200).json({
            status: true,
            message: "Password reset link sent successfully",
        });
    } catch (error) {
        console.error("RESET PASSWORD LINK ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to send password reset link",
        });
    }
};

exports.addNote = async (req, res) => {
    try {
        const { id } = req.params;
        const note = String(req.body?.note || "").trim();

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

        if (!note) {
            return res.status(400).json({
                status: false,
                message: "Note is required",
            });
        }

        if (note.length > 2000) {
            return res.status(400).json({
                status: false,
                message: "Note is too long (max 2000 characters)",
            });
        }

        const exists = await User.exists({ _id: id });

        if (!exists) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        const created = await CustomerNote.create({
            userId: id,
            note,
            createdBy: getAdminId(req),
        });

        return res.status(201).json({
            status: true,
            message: "Note added successfully",
            data: created,
        });
    } catch (error) {
        console.error("ADD NOTE ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to add note",
        });
    }
};

exports.updateTags = async (req, res) => {
    try {
        const { id } = req.params;
        const tags = req.body?.tags;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

        if (!Array.isArray(tags)) {
            return res.status(400).json({
                status: false,
                message: "Tags must be an array",
            });
        }

        const cleaned = [...new Set(tags.map((tag) => String(tag).toUpperCase()))];
        const invalid = cleaned.filter((tag) => !ALLOWED_TAGS.includes(tag));

        if (invalid.length) {
            return res.status(400).json({
                status: false,
                message: `Invalid tag: ${invalid.join(", ")}. Allowed: ${ALLOWED_TAGS.join(", ")}`,
            });
        }

        const user = await User.findByIdAndUpdate(
            id,
            { $set: { tags: cleaned } },
            { new: true }
        ).select("tags");

        if (!user) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        return res.status(200).json({
            status: true,
            message: "Customer tag updated",
            data: { tags: user.tags },
        });
    } catch (error) {
        console.error("UPDATE TAGS ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to update customer tag",
        });
    }
};

exports.requestDataExport = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

        const user = await User.exists({ _id: id });

        if (!user) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        const token = crypto.randomBytes(32).toString("hex");
        const request = await PrivacyRequest.create({
            userId: id,
            type: "EXPORT",
            status: "PENDING",
            requestedBy: getAdminId(req),
            downloadTokenHash: sha256(token),
        });

        const configuredBase = new URL(
            process.env.API_BASE_URL || `${req.protocol}://${req.get("host")}`
        );
        const routePrefix = (req.baseUrl || "").replace(/\/+$/, "");
        let basePath = configuredBase.pathname.replace(/\/+$/, "");
        if (routePrefix && !basePath.endsWith(routePrefix)) basePath += routePrefix;
        configuredBase.pathname = `${basePath}/customers/privacy/download/${token}`;
        configuredBase.search = "";
        configuredBase.hash = "";

        // Respond before loading all related customer records. Large exports
        // can otherwise exceed proxy/browser request timeouts.
        setImmediate(() => generateCustomerExport(String(id), request._id));

        return res.status(202).json({
            status: true,
            message: "Customer data export is being prepared",
            data: {
                requestId: String(request._id),
                downloadUrl: configuredBase.toString(),
                expiresInMinutes: EXPORT_LINK_MINUTES,
            },
        });
    } catch (error) {
        console.error("REQUEST DATA EXPORT ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to export customer data",
        });
    }
};

const generateCustomerExport = async (userId, requestId) => {
    let filePath;
    try {
        const user = await User.findById(userId).select(USER_HIDDEN_FIELDS).lean();
        if (!user) throw new Error("Customer not found while preparing export");

        const [orders, wishlist, aiHistory, siteAddresses, reviews] = await Promise.all([
            Order.find({ userid: userId }).lean(),
            Wishlist.find({ userId }).lean(),
            AIAnalysis.find({ userId }).lean(),
            SiteAddress.find({ userId }).lean(),
            getReviews(userId),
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

        await fs.promises.mkdir(EXPORT_DIR, { recursive: true });
        filePath = path.join(EXPORT_DIR, `${requestId}.json`);
        await fs.promises.writeFile(filePath, JSON.stringify(exportData, null, 2), "utf8");

        await PrivacyRequest.findOneAndUpdate(
            { _id: requestId, status: "PENDING" },
            {
                $set: {
                    filePath,
                    status: "COMPLETED",
                    completedAt: new Date(),
                    downloadExpiresAt: new Date(Date.now() + EXPORT_LINK_MINUTES * 60 * 1000),
                },
            }
        );
    } catch (error) {
        if (filePath) await fs.promises.unlink(filePath).catch(() => {});
        console.error("GENERATE CUSTOMER EXPORT ERROR:", error);
        await PrivacyRequest.findByIdAndUpdate(requestId, {
            $set: { status: "REJECTED", remarks: error.message || "Failed to prepare customer export" },
        }).catch((updateError) => console.error("UPDATE EXPORT STATUS ERROR:", updateError));
    }
};

exports.getDataExportStatus = async (req, res) => {
    try {
        const { requestId } = req.params;
        if (!isValidObjectId(requestId)) {
            return res.status(400).json({ status: false, message: "Invalid export request ID" });
        }
        const request = await PrivacyRequest.findOne({ _id: requestId, type: "EXPORT" })
            .select("status remarks downloadExpiresAt")
            .lean();
        if (!request) return res.status(404).json({ status: false, message: "Export request not found" });
        return res.status(200).json({
            status: true,
            data: {
                status: request.status,
                message: request.status === "REJECTED" ? request.remarks : undefined,
            },
        });
    } catch (error) {
        console.error("GET CUSTOMER EXPORT STATUS ERROR:", error);
        return res.status(500).json({ status: false, message: "Failed to check export status" });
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
            return res.status(410).json({
                status: false,
                message: "This download link is invalid or has expired",
            });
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
        console.error("DOWNLOAD EXPORT ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to download export",
        });
    }
};

exports.requestAccountDeletion = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid customer ID",
            });
        }

        const exists = await User.exists({ _id: id });

        if (!exists) {
            return res.status(404).json({
                status: false,
                message: "Customer not found",
            });
        }

        const pending = await PrivacyRequest.findOne({
            userId: id,
            type: "DELETE",
            status: "PENDING",
        });

        if (pending) {
            return res.status(409).json({
                status: false,
                message: "A deletion request for this customer is already pending",
            });
        }

        const request = await PrivacyRequest.create({
            userId: id,
            type: "DELETE",
            status: "PENDING",
            requestedBy: getAdminId(req),
        });

        return res.status(201).json({
            status: true,
            message: "Customer deletion request submitted",
            data: { requestId: request._id },
        });
    } catch (error) {
        console.error("REQUEST ACCOUNT DELETION ERROR:", error);

        return res.status(500).json({
            status: false,
            message: error.message || "Failed to submit deletion request",
        });
    }
};
