const axios = require("axios");

const PaymentDetail = require("../../models/payment-details");
const Return = require("../../models/ReturnModel");
const Order = require("../../models/Orders");

const RAZORPAY_BASE_URL = "https://api.razorpay.com/v1";


const sendSuccess = (res, message, data) => {
    return res.status(200).json({
        status: true,
        message,
        data,
    });
};

const sendError = (res, error, message) => {
    console.error(message, error?.response?.data || error);

    return res.status(500).json({
        status: false,
        message:
            (error?.response?.status === 401 && "Razorpay rejected the saved keys. Check the Razorpay key ID and secret.") ||
            error?.response?.data?.error?.description ||
            error?.message ||
            message,
    });
};

const escapeRegex = (value = "") => {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const buildSearch = (search, fields) => {
    if (!search || !search.trim()) return null;

    const regex = new RegExp(escapeRegex(search.trim()), "i");

    return {
        $or: fields.map((field) => ({
            [field]: regex,
        })),
    };
};

const buildDateFilter = (query) => {
    const dateFilter = {};

    if (query.startDate) {
        const start = new Date(`${query.startDate}T00:00:00.000Z`);

        if (!Number.isNaN(start.getTime())) {
            dateFilter.$gte = start;
        }
    }

    if (query.endDate) {
        const end = new Date(`${query.endDate}T23:59:59.999Z`);

        if (!Number.isNaN(end.getTime())) {
            dateFilter.$lte = end;
        }
    }

    return Object.keys(dateFilter).length
        ? { createdAt: dateFilter }
        : null;
};

const combineFilters = (...filters) => {
    const validFilters = filters.filter(Boolean);

    if (!validFilters.length) return {};
    if (validFilters.length === 1) return validFilters[0];

    return { $and: validFilters };
};

const getRazorpayAuth = () => {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
        throw new Error("Razorpay is not connected. Add the Razorpay key ID and secret to the server settings.");
    }

    return {
        username: keyId,
        password: keySecret,
    };
};


exports.getPayments = async (req, res) => {
    try {
        const { search, status, method } = req.query;

        const filters = [];

        const dateFilter = buildDateFilter(req.query);
        if (dateFilter) filters.push(dateFilter);

        const searchFilter = buildSearch(search, [
            "orderId",
            "invoiceId",
            "paymentId",
            "gatewayReference",
            "gateway",
            "paymentMethod",
            "paymentStatus",
        ]);

        if (searchFilter) filters.push(searchFilter);

        if (status) {
            filters.push({
                paymentStatus: status.toUpperCase(),
            });
        }

        if (method) {
            filters.push({
                paymentMethod: new RegExp(escapeRegex(method), "i"),
            });
        }

        const payments = await PaymentDetail.find(
            combineFilters(...filters)
        )
            .select("-responseData")
            .sort({ createdAt: -1 })
            .lean();

        return sendSuccess(
            res,
            "Payment transactions fetched successfully",
            {
                payments,
                total: payments.length,
            }
        );
    } catch (error) {
        return sendError(
            res,
            error,
            "Failed to fetch payment transactions"
        );
    }
};


exports.getPaymentById = async (req, res) => {
    try {
        const payment = await PaymentDetail.findById(req.params.id)
            .select("-responseData")
            .lean();

        if (!payment) {
            return res.status(404).json({
                status: false,
                message: "Payment not found",
            });
        }

        const order = await Order.findOne({
            orderId: payment.orderId,
        })
            .select(
                "orderId invoiceId userid amount subtotal paymentStatus paymentMethod orderStatus delivery_Address"
            )
            .lean();

        return sendSuccess(
            res,
            "Payment details fetched successfully",
            {
                payment,
                order,
            }
        );
    } catch (error) {
        return sendError(
            res,
            error,
            "Failed to fetch payment details"
        );
    }
};


// exports.getRefunds = async (req, res) => {
//     try {
//         const { search, status } = req.query;

//         console.log('req.query--------------------', req.query)

//         const filters = [
//             {
//                 "refund.status": {
//                     $in: ["PROCESSING", "SUCCESS", "FAILED"],
//                 },
//             },
//         ];

//         const dateFilter = buildDateFilter(req.query);
//         if (dateFilter) filters.push(dateFilter);

//         const searchFilter = buildSearch(search, [
//             "returnId",
//             "orderNumber",
//             "refund.gatewayRefundId",
//             "refund.reason",
//             "reason",
//         ]);

//         if (searchFilter) filters.push(searchFilter);

//         if (status) {
//             filters.push({
//                 "refund.status": status.toUpperCase(),
//             });
//         }

//         const refunds = await Return.find(
//             combineFilters(...filters)
//         )
//             .populate({
//                 path: "orderId",
//                 select: "orderId invoiceId amount paymentStatus",
//             })
//             .populate({
//                 path: "userid",
//                 select: "username lastname email mobile",
//             })
//             .select(
//                 "returnId orderId orderNumber userid reason description refund status createdAt updatedAt"
//             )
//             .sort({ updatedAt: -1 })
//             .lean();

//         return sendSuccess(
//             res,
//             "Refund records fetched successfully",
//             {
//                 refunds,
//                 total: refunds.length,
//             }
//         );
//     } catch (error) {
//         return sendError(
//             res,
//             error,
//             "Failed to fetch refund records"
//         );
//     }
// };


exports.getRefunds = async (req, res) => {
    try {
        const { search, status } = req.query;

        const filters = [
            {
                "refund.status": {
                    $in: ["NOT_INITIATED", "PROCESSING", "SUCCESS", "FAILED"],
                },
            },
        ];

        const dateFilter = buildDateFilter(req.query);
        if (dateFilter) {
            filters.push(dateFilter);
        }

        const searchFilter = buildSearch(search, [
            "returnId",
            "orderNumber",
            "refund.gatewayRefundId",
            "refund.reason",
            "reason",
            "description",
        ]);

        if (searchFilter) {
            filters.push(searchFilter);
        }

        if (status) {
            filters.push({
                "refund.status": status.toUpperCase(),
            });
        }

        const refunds = await Return.find(
            combineFilters(...filters)
        )
            .populate({
                path: "orderId",
                select: "orderId invoiceId amount paymentStatus orderStatus",
            })
            .populate({
                path: "userid",
                select: "username lastname email mobile",
            })
            .select(
                "returnId orderId orderNumber userid items reason description status pickup received refund timeline createdAt updatedAt"
            )
            .sort({ updatedAt: -1 })
            .lean();

        res.set("Cache-Control", "no-store");

        return sendSuccess(res, "Refund records fetched successfully", {
            refunds,
            total: refunds.length,
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Failed to fetch refund records"
        );
    }
};


exports.getFailedPayments = async (req, res) => {
    try {
        const { search, method } = req.query;

        const filters = [
            {
                paymentStatus: "FAILED",
            },
        ];

        const dateFilter = buildDateFilter(req.query);
        if (dateFilter) filters.push(dateFilter);

        const searchFilter = buildSearch(search, [
            "orderId",
            "invoiceId",
            "paymentId",
            "gatewayReference",
            "paymentMethod",
            "failureReason",
        ]);

        if (searchFilter) filters.push(searchFilter);

        if (method) {
            filters.push({
                paymentMethod: new RegExp(escapeRegex(method), "i"),
            });
        }

        const failedPayments = await PaymentDetail.find(
            combineFilters(...filters)
        )
            .select("-responseData")
            .sort({ createdAt: -1 })
            .lean();

        return sendSuccess(
            res,
            "Failed payments fetched successfully",
            {
                failedPayments,
                total: failedPayments.length,
            }
        );
    } catch (error) {
        return sendError(
            res,
            error,
            "Failed to fetch failed payments"
        );
    }
};



const fetchRazorpaySettlements = async (query = {}) => {
    const auth = getRazorpayAuth();

    const params = {
        count: 100,
        skip: 0,
    };

    if (query.startDate) {
        const from = Math.floor(
            new Date(`${query.startDate}T00:00:00.000Z`).getTime() / 1000
        );

        if (Number.isFinite(from)) params.from = from;
    }

    if (query.endDate) {
        const to = Math.floor(
            new Date(`${query.endDate}T23:59:59.000Z`).getTime() / 1000
        );

        if (Number.isFinite(to)) params.to = to;
    }

    let allItems = [];
    let hasMore = true;

    while (hasMore) {
        const response = await axios.get(
            `${RAZORPAY_BASE_URL}/settlements`,
            {
                auth,
                params,
            }
        );

        const items = response.data?.items || [];

        allItems = allItems.concat(items);

        if (items.length < params.count) {
            hasMore = false;
        } else {
            params.skip += params.count;
        }
    }

    return allItems.map((item) => ({
        id: item.id,
        settlementId: item.id,

        amount: Number(item.amount || 0) / 100,
        fees: Number(item.fees || 0) / 100,
        tax: Number(item.tax || 0) / 100,

        netAmount:
            (Number(item.amount || 0) -
                Number(item.fees || 0) -
                Number(item.tax || 0)) /
            100,

        utr: item.utr || "",
        status: item.status || "unknown",
        currency: item.currency || "INR",
        created_at: item.created_at || null,

        settledAt: item.created_at
            ? new Date(item.created_at * 1000)
            : null,
    }));
};

exports.getSettlements = async (req, res) => {
    try {
        let settlements = await fetchRazorpaySettlements(req.query);

        // Apply search and status filters to the fetched Razorpay records.
        if (req.query.status) {
            settlements = settlements.filter(
                (item) =>
                    item.status.toUpperCase() ===
                    req.query.status.toUpperCase()
            );
        }

        if (req.query.search) {
            const search = req.query.search.toLowerCase();

            settlements = settlements.filter((item) =>
                [
                    item.id,
                    item.utr,
                    item.status,
                ].some((value) =>
                    String(value || "").toLowerCase().includes(search)
                )
            );
        }

        return sendSuccess(
            res,
            "Razorpay settlements fetched successfully",
            {
                settlements,
                total: settlements.length,
            }
        );
    } catch (error) {
        return sendError(
            res,
            error,
            "Failed to fetch Razorpay settlements"
        );
    }
};



exports.syncSettlements = async (req, res) => {
    try {
        const settlements = await fetchRazorpaySettlements({
            startDate: req.body.from,
            endDate: req.body.to,
        });

        return sendSuccess(
            res,
            "Razorpay settlements synchronized successfully",
            {
                syncedCount: settlements.length,
                settlements,
            }
        );
    } catch (error) {
        return sendError(
            res,
            error,
            "Failed to synchronize Razorpay settlements"
        );
    }
};