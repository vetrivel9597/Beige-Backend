
const mongoose = require("mongoose");

const ReviewSchema = new mongoose.Schema(
  {
    // Customer who submitted the review
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Product being reviewed
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },

    // Related order (optional)
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Orders",
      default: null,
    },

    // Customer rating
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },

    // Customer review
    reviewText: {
      type: String,
      required: true,
      trim: true,
      maxlength: 3000,
    },

    // Review images (Cloudinary URLs)
    photos: {
      type: [String],
      default: [],
    },

    // Purchase verification
    isVerifiedPurchase: {
      type: Boolean,
      default: false,
    },

    // Admin moderation status
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "PENDING",
      index: true,
    },

    // Featured review
    isFeatured: {
      type: Boolean,
      default: false,
      index: true,
    },

    // Spam or inappropriate content flag
    isFlagged: {
      type: Boolean,
      default: false,
      index: true,
    },

    flaggedReasons: {
      type: [String],
      default: [],
    },

    // Admin response
    adminReply: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },

    repliedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    repliedAt: {
      type: Date,
      default: null,
    },

    // Rejection information
    rejectedReason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 1000,
    },

    // Review submission date
    reviewedAt: {
      type: Date,
      default: Date.now,
    },

    // Admin moderation information
    moderatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    moderatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// One customer can submit only one review per product
ReviewSchema.index(
  { userId: 1, productId: 1 },
  { unique: true }
);

// Useful admin filters
ReviewSchema.index({ status: 1, createdAt: -1 });
ReviewSchema.index({ rating: 1 });
ReviewSchema.index({ isFeatured: 1, status: 1 });
ReviewSchema.index({ isFlagged: 1, status: 1 });

module.exports =
  mongoose.models.Review ||
  mongoose.model("Review", ReviewSchema);
