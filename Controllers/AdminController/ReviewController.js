
const mongoose = require("mongoose");

const ReviewModel = require("../../models/Review");
const ProductModel = require("../../models/Product");
const UserModel = require("../../models/User");

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const isValidObjectId = (id) => {
    return mongoose.Types.ObjectId.isValid(id);
};

const escapeRegex = (value) => {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getAdminId = (req) => {
    const adminId =
        req.admin?._id ||
        req.user?._id ||
        req.user?.id ||
        null;

    return adminId && isValidObjectId(adminId)
        ? adminId
        : null;
};

const PRODUCT_FIELDS = "productname pagelink productimages price sellingPrice";

const USER_FIELDS = "username name firstname lastname email mobile";

const populateReview = (query) => {
    return query
        .populate("productId", PRODUCT_FIELDS)
        .populate("userId", USER_FIELDS);
};

// Format review response
const formatReview = (review) => {
    if (!review) return null;

    const {
        adminReply,
        repliedAt,
        repliedBy,
        flaggedReasons,
        ...rest
    } = review;

    let createdAt = rest.createdAt || rest.reviewedAt || null;

    // Fallback if createdAt is unavailable
    if (!createdAt && rest._id) {
        try {
            createdAt = new mongoose.Types.ObjectId(
                String(rest._id)
            ).getTimestamp();
        } catch (error) {
            createdAt = null;
        }
    }

    return {
        ...rest,

        createdAt,

        flaggedReasons: flaggedReasons || [],

        flagReason: flaggedReasons || [],

        adminReply: adminReply
            ? {
                message: adminReply,
                repliedAt: repliedAt || null,
                repliedBy: repliedBy || null,
            }
            : null,
    };
};

// Common error response
const serverError = (res, error, message) => {
    console.error(message, error);

    return res.status(500).json({
        status: false,
        message: error.message || message,
    });
};

// --------------------------------------------------
// GET ALL REVIEWS
// GET /admin/reviews
// --------------------------------------------------

exports.getAllReviews = async (req, res) => {
    try {
        const {
            search,
            status,
            rating,
            startDate,
            endDate,
            isFlagged,
            isFeatured,
            page = 1,
            limit = 10,
        } = req.query;

        const currentPage = Math.max(1, Number(page) || 1);
        const pageLimit = Math.min(
            100,
            Math.max(1, Number(limit) || 10)
        );

        const skip = (currentPage - 1) * pageLimit;

        const filter = {};

        // Status filter
        if (status) {
            const normalizedStatus = String(status).toUpperCase();

            if (
                !["PENDING", "APPROVED", "REJECTED"].includes(
                    normalizedStatus
                )
            ) {
                return res.status(400).json({
                    status: false,
                    message: "Invalid review status",
                });
            }

            filter.status = normalizedStatus;
        }

        // Rating filter
        if (rating !== undefined && rating !== "") {
            const ratingNumber = Number(rating);

            if (
                !Number.isInteger(ratingNumber) ||
                ratingNumber < 1 ||
                ratingNumber > 5
            ) {
                return res.status(400).json({
                    status: false,
                    message: "Rating must be between 1 and 5",
                });
            }

            filter.rating = ratingNumber;
        }

        // Flagged filter
        if (isFlagged === "true") {
            filter.isFlagged = true;
        } else if (isFlagged === "false") {
            filter.isFlagged = false;
        }

        // Featured filter
        if (isFeatured === "true") {
            filter.isFeatured = true;
        } else if (isFeatured === "false") {
            filter.isFeatured = false;
        }

        // Date filter
        if (startDate || endDate) {
            const dateFilter = {};

            if (startDate) {
                const start = new Date(startDate);

                if (Number.isNaN(start.getTime())) {
                    return res.status(400).json({
                        status: false,
                        message: "Invalid start date",
                    });
                }

                start.setHours(0, 0, 0, 0);
                dateFilter.$gte = start;
            }

            if (endDate) {
                const end = new Date(endDate);

                if (Number.isNaN(end.getTime())) {
                    return res.status(400).json({
                        status: false,
                        message: "Invalid end date",
                    });
                }

                end.setHours(23, 59, 59, 999);
                dateFilter.$lte = end;
            }

            if (
                dateFilter.$gte &&
                dateFilter.$lte &&
                dateFilter.$gte > dateFilter.$lte
            ) {
                return res.status(400).json({
                    status: false,
                    message: "Start date cannot be after end date",
                });
            }

            filter.createdAt = dateFilter;
        }

        // Search customer, product and review text
        if (search && search.trim()) {
            const regex = new RegExp(
                escapeRegex(search.trim()),
                "i"
            );

            const [products, users] = await Promise.all([
                ProductModel.find({
                    productname: regex,
                })
                    .select("_id")
                    .lean(),

                UserModel.find({
                    $or: [
                        { username: regex },
                        { name: regex },
                        { firstname: regex },
                        { lastname: regex },
                        { email: regex },
                        { mobile: regex },
                    ],
                })
                    .select("_id")
                    .lean(),
            ]);

            filter.$or = [
                { reviewText: regex },
                {
                    productId: {
                        $in: products.map((item) => item._id),
                    },
                },
                {
                    userId: {
                        $in: users.map((item) => item._id),
                    },
                },
            ];
        }

        const [
            reviews,
            totalReviews,
            pendingCount,
            approvedCount,
            rejectedCount,
            flaggedCount,
            featuredCount,
            ratingSummary,
        ] = await Promise.all([
            populateReview(
                ReviewModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(pageLimit)
            ).lean(),

            ReviewModel.countDocuments(filter),

            ReviewModel.countDocuments({
                ...filter,
                status: "PENDING",
            }),

            ReviewModel.countDocuments({
                ...filter,
                status: "APPROVED",
            }),

            ReviewModel.countDocuments({
                ...filter,
                status: "REJECTED",
            }),

            ReviewModel.countDocuments({
                ...filter,
                isFlagged: true,
            }),

            ReviewModel.countDocuments({
                ...filter,
                isFeatured: true,
            }),

            ReviewModel.aggregate([
                {
                    $match: {
                        ...filter,
                        status: "APPROVED",
                    },
                },
                {
                    $group: {
                        _id: null,
                        averageRating: {
                            $avg: "$rating",
                        },
                        totalRatings: {
                            $sum: 1,
                        },
                    },
                },
            ]),
        ]);

        const averageRating =
            ratingSummary.length > 0
                ? Number(
                    ratingSummary[0].averageRating.toFixed(1)
                )
                : 0;

        return res.status(200).json({
            status: true,
            message: "Reviews fetched successfully",

            data: reviews.map(formatReview),

            pagination: {
                total: totalReviews,
                page: currentPage,
                limit: pageLimit,
                totalPages: Math.ceil(
                    totalReviews / pageLimit
                ),
            },

            summary: {
                totalReviews,
                pending: pendingCount,
                approved: approvedCount,
                rejected: rejectedCount,
                flagged: flaggedCount,
                featured: featuredCount,
                averageRating,
            },
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "GET REVIEWS ERROR"
        );
    }
};

// --------------------------------------------------
// GET SINGLE REVIEW
// GET /admin/reviews/:id
// --------------------------------------------------

exports.getSingleReview = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid review ID",
            });
        }

        const review = await populateReview(
            ReviewModel.findById(id)
        ).lean();

        if (!review) {
            return res.status(404).json({
                status: false,
                message: "Review not found",
            });
        }

        return res.status(200).json({
            status: true,
            message: "Review fetched successfully",
            data: formatReview(review),
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "GET SINGLE REVIEW ERROR"
        );
    }
};

// --------------------------------------------------
// APPROVE REVIEW
// PATCH /admin/reviews/approve/:id
// --------------------------------------------------

exports.approveReview = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid review ID",
            });
        }

        const review = await ReviewModel.findById(id);

        if (!review) {
            return res.status(404).json({
                status: false,
                message: "Review not found",
            });
        }

        if (review.status === "APPROVED") {
            return res.status(400).json({
                status: false,
                message: "Review is already approved",
            });
        }

        // Required references must exist
        if (!review.userId || !review.productId) {
            return res.status(400).json({
                status: false,
                message: "Review is missing customer or product information. Correct the review record before approving it.",
            });
        }

        // Update only moderation fields. Calling save() here revalidates every
        // field in older/imported review documents; a malformed stored date
        // (for example { $date: "..." }) would prevent approval even though
        // this action does not change that date.
        const update = {
            $set: {
                status: "APPROVED",
                rejectedReason: "",
                isFeatured: false,
                moderatedBy: getAdminId(req),
                moderatedAt: new Date(),
            },
        };

        const updatedReview = await ReviewModel.findOneAndUpdate(
            { _id: id, status: { $ne: "APPROVED" } },
            update,
            { new: true, runValidators: false }
        );

        if (!updatedReview) {
            return res.status(409).json({
                status: false,
                message: "Review was changed by another request. Refresh and try again.",
            });
        }

        const result = await populateReview(
            ReviewModel.findById(id)
        ).lean();

        return res.status(200).json({
            status: true,
            message: "Review approved successfully",
            data: formatReview(result),
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "APPROVE REVIEW ERROR"
        );
    }
};

// --------------------------------------------------
// REJECT REVIEW
// PATCH /admin/reviews/reject/:id
// Body: { reason: "..." }
// --------------------------------------------------

exports.rejectReview = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid review ID",
            });
        }

        if (
            typeof reason !== "string" ||
            !reason.trim()
        ) {
            return res.status(400).json({
                status: false,
                message: "Rejection reason is required",
            });
        }

        if (reason.trim().length > 1000) {
            return res.status(400).json({
                status: false,
                message: "Rejection reason must be within 1000 characters",
            });
        }

        const review = await ReviewModel.findById(id);

        if (!review) {
            return res.status(404).json({
                status: false,
                message: "Review not found",
            });
        }

        if (review.status === "REJECTED") {
            return res.status(400).json({
                status: false,
                message: "Review is already rejected",
            });
        }

        // Avoid validating unrelated legacy fields (including imported
        // Extended JSON dates) when changing only moderation state.
        const updatedReview = await ReviewModel.findOneAndUpdate(
            { _id: id, status: { $ne: "REJECTED" } },
            {
                $set: {
                    status: "REJECTED",
                    rejectedReason: reason.trim(),
                    isFeatured: false,
                    moderatedBy: getAdminId(req),
                    moderatedAt: new Date(),
                },
            },
            { new: true, runValidators: false }
        );

        if (!updatedReview) {
            return res.status(409).json({
                status: false,
                message: "Review was changed by another request. Refresh and try again.",
            });
        }

        const result = await populateReview(
            ReviewModel.findById(id)
        ).lean();

        return res.status(200).json({
            status: true,
            message: "Review rejected successfully",
            data: formatReview(result),
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "REJECT REVIEW ERROR"
        );
    }
};

// --------------------------------------------------
// REPLY TO REVIEW
// POST /admin/reviews/reply/:id
// Body: { message: "..." }
// --------------------------------------------------

exports.replyToReview = async (req, res) => {
    try {
        const { id } = req.params;
        const { message } = req.body;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid review ID",
            });
        }

        if (
            typeof message !== "string" ||
            !message.trim()
        ) {
            return res.status(400).json({
                status: false,
                message: "Reply message is required",
            });
        }

        if (message.trim().length > 2000) {
            return res.status(400).json({
                status: false,
                message: "Reply must be within 2000 characters",
            });
        }

        const review = await ReviewModel.findById(id);

        if (!review) {
            return res.status(404).json({
                status: false,
                message: "Review not found",
            });
        }

        if (review.status !== "APPROVED") {
            return res.status(400).json({
                status: false,
                message: "Only approved reviews can be replied to",
            });
        }

        // Save just the reply fields so malformed dates or missing references
        // on older review documents do not block this moderation action.
        const updatedReview = await ReviewModel.findOneAndUpdate(
            { _id: id, status: "APPROVED" },
            {
                $set: {
                    adminReply: message.trim(),
                    repliedBy: getAdminId(req),
                    repliedAt: new Date(),
                },
            },
            { new: true, runValidators: false }
        );

        if (!updatedReview) {
            return res.status(409).json({
                status: false,
                message: "Review status changed before the reply was saved. Refresh and try again.",
            });
        }

        const result = await populateReview(
            ReviewModel.findById(id)
        ).lean();

        return res.status(200).json({
            status: true,
            message: "Public reply submitted successfully",
            data: formatReview(result),
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "REPLY REVIEW ERROR"
        );
    }
};

// --------------------------------------------------
// FEATURE / UNFEATURE REVIEW
// PATCH /admin/reviews/feature/:id
// Body: { isFeatured: true }
// --------------------------------------------------

exports.featureReview = async (req, res) => {
    try {
        const { id } = req.params;
        const { isFeatured } = req.body;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid review ID",
            });
        }

        if (typeof isFeatured !== "boolean") {
            return res.status(400).json({
                status: false,
                message: "isFeatured must be true or false",
            });
        }

        const review = await ReviewModel.findById(id);

        if (!review) {
            return res.status(404).json({
                status: false,
                message: "Review not found",
            });
        }

        if (
            isFeatured &&
            review.status !== "APPROVED"
        ) {
            return res.status(400).json({
                status: false,
                message: "Only approved reviews can be featured",
            });
        }

        review.isFeatured = isFeatured;
        review.moderatedBy = getAdminId(req);
        review.moderatedAt = new Date();

        await review.save();

        const result = await populateReview(
            ReviewModel.findById(id)
        ).lean();

        return res.status(200).json({
            status: true,
            message: isFeatured
                ? "Review featured successfully"
                : "Review removed from featured reviews",
            data: formatReview(result),
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "FEATURE REVIEW ERROR"
        );
    }
};

// --------------------------------------------------
// DELETE REVIEW
// DELETE /admin/reviews/:id
// --------------------------------------------------

exports.deleteReview = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid review ID",
            });
        }

        const review = await ReviewModel.findById(id);

        if (!review) {
            return res.status(404).json({
                status: false,
                message: "Review not found",
            });
        }

        await ReviewModel.findByIdAndDelete(id);

        return res.status(200).json({
            status: true,
            message: "Review deleted successfully",
        });

    } catch (error) {
        return serverError(
            res,
            error,
            "DELETE REVIEW ERROR"
        );
    }
};
