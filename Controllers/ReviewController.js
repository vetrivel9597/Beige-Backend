const mongoose = require("mongoose");
const Review = require("../models/Review");
const Product = require("../models/Product");
const User = require("../models/User");

exports.listProductReviews = async (req, res) => {
  try {
    const { productId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ status: false, message: "Invalid product ID" });
    }

    const [reviews, myReview] = await Promise.all([
      Review.find({ productId, status: "APPROVED" })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
      req.authUserId
        ? Review.findOne({ productId, userId: req.authUserId }).select("status").lean()
        : null,
    ]);
    const userIds = [...new Set(reviews
      .map((review) => String(review.userId || ""))
      .filter((id) => mongoose.Types.ObjectId.isValid(id)))];
    const users = userIds.length
      ? await User.find({ _id: { $in: userIds } }).select("username firstname lastname").lean()
      : [];
    const userNames = new Map(users.map((user) => [String(user._id),
      [user.username, user.firstname, user.lastname].filter(Boolean).join(" ") || "Customer"]));

    const items = reviews.map((review) => ({
      _id: review._id,
      rating: review.rating,
      reviewText: review.reviewText,
      photos: Array.isArray(review.photos) ? review.photos : [],
      isVerifiedPurchase: Boolean(review.isVerifiedPurchase),
      createdAt: review.createdAt instanceof Date
        ? review.createdAt.toISOString()
        : (typeof review.createdAt === "string" ? review.createdAt : null),
      reviewerName: userNames.get(String(review.userId || "")) || "Customer",
    }));

    const ratingTotal = items.reduce((sum, review) => sum + Number(review.rating || 0), 0);
    return res.json({
      status: true,
      data: {
        reviews: items,
        count: items.length,
        averageRating: items.length ? Number((ratingTotal / items.length).toFixed(1)) : 0,
        myReviewStatus: myReview?.status || null,
      },
    });
  } catch (error) {
    console.error("LIST PRODUCT REVIEWS ERROR:", error);
    return res.status(500).json({ status: false, message: "Unable to load product reviews" });
  }
};

exports.createProductReview = async (req, res) => {
  try {
    const { productId } = req.params;
    const userId = res.locals.user_id;
    const body = req.body?.data || req.body || {};
    const rating = Number(body.rating);
    const reviewText = typeof body.reviewText === "string" ? body.reviewText.trim() : "";

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ status: false, message: "Invalid product ID" });
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ status: false, message: "Choose a rating from 1 to 5" });
    }
    if (!reviewText) {
      return res.status(400).json({ status: false, message: "Write a review before submitting" });
    }
    if (reviewText.length > 3000) {
      return res.status(400).json({ status: false, message: "Review must be 3000 characters or fewer" });
    }
    if (!await Product.exists({ _id: productId })) {
      return res.status(404).json({ status: false, message: "Product not found" });
    }

    const review = await Review.create({
      userId,
      productId,
      rating,
      reviewText,
      status: "PENDING",
      isVerifiedPurchase: false,
    });
    return res.status(201).json({
      status: true,
      message: "Review submitted and awaiting approval",
      data: { reviewId: review._id, status: review.status },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        status: false,
        message: "You have already reviewed this product",
      });
    }
    console.error("CREATE PRODUCT REVIEW ERROR:", error);
    return res.status(500).json({ status: false, message: "Unable to submit your review" });
  }
};
