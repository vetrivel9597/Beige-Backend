const { publicConfig, requireEnabled } = require("../services/aiAvailability");
const LookRecipes = require("../Controllers/LookRecipesController");
var express = require("express");
var router = express.Router();
const Userroute = require("../Controllers/UserController");
const blogModule = require("../models/Blog");
const faqModule = require('../models/faq');
const categoryModule = require('../models/categories');
const adminAuth = require("../Middleware/adminAuth");
const CheckAdminPermission = require("../Middleware/CheckAdminPermission");
const userauth = require("../Middleware/auth")
const siteSetting = require("../models/siteSetting.js")
const { uploads } = require("../cloudinary/storage");
const paymentController = require('../Controllers/payment.js');
const optionalAuth = require('../Middleware/optionalAuth');
const Product = require("../models/Product.js")
const multer = require("multer");
const AiController = require("../Controllers/AiController.js");
const AuthController = require("../Controllers/AuthController.js");
const aiAnalysisController = require("../Controllers/AIAnalysisController.js")
const ReviewController = require("../Controllers/ReviewController.js");
const UserMarketingController = require("../Controllers/UserMarketingController.js");
const LandingPage = require("../models/LandingPage");
const CmsBanner = require("../models/Banner");
const CmsBlog = require("../models/Blog");
const { getOpenDeletionRequest, submitDeletionRequest } = require("../services/privacyRequests");
const StorefrontShades = require("../Controllers/StorefrontShadesController");
const CmsStaticPage = require("../models/StaticPage");
require('../config/environment');




const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 3,
    fileSize: 50 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "video/mp4",
      "video/quicktime",
      "video/webm",
      "video/x-m4v",
      "video/x-msvideo",
      "video/x-matroska",
      "video/3gpp",
    ];

    const allowedExtensions = /\.(jpe?g|png|webp|mp4|mov|webm|m4v|avi|mkv|3gp)$/i;

    if (!allowedTypes.includes(file.mimetype) && !allowedExtensions.test(file.originalname || "")) {
      return cb(new Error("Upload a supported image or video file."));
    }

    cb(null, true);
  },
});

function checkedAiUpload(readFiles, normalize = () => {}) {
  return (req, res, next) => readFiles(req, res, (error) => {
    if (!error) {
      normalize(req);
      return next();
    }
    const message = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE"
      ? "Upload file must be 50 MB or smaller."
      : error.message || "Unable to receive the uploaded media.";
    return res.status(400).json({ success: false, message });
  });
}

const aiMediaUpload = checkedAiUpload(upload.fields([
  { name: "image", maxCount: 1 }, { name: "reference", maxCount: 1 },
]), (req) => { req.file = req.files?.image?.[0]; });
const skinMediaUpload = checkedAiUpload(upload.fields(
  ["image", "left", "right", "frame2", "frame3"].map((name) => ({ name, maxCount: 1 }))
), (req) => { req.file = req.files?.image?.[0]; });


// Public, read-only views of content managed in the admin CMS.
router.get('/api/cms/home', async (req, res, next) => {
  try {
    const page = await LandingPage.findOne({ pageKey: 'HOME' }).lean();
    const sections = (page?.sections || [])
      .filter((section) => section.enabled !== false)
      .sort((left, right) => (left.displayOrder || 0) - (right.displayOrder || 0));
    res.json({ status: true, configured: Boolean(page), sections });
  } catch (error) { next(error); }
});

router.get('/api/cms/banners', async (req, res, next) => {
  try {
    const now = new Date();
    const banners = await CmsBanner.find({
      status: 'ACTIVE',
      $and: [
        { $or: [{ startDate: null }, { startDate: { $exists: false } }, { startDate: { $lte: now } }] },
        { $or: [{ endDate: null }, { endDate: { $exists: false } }, { endDate: { $gte: now } }] }
      ]
    }).sort({ displayOrder: 1, createdAt: -1 }).lean();
    res.json({ status: true, banners });
  } catch (error) { next(error); }
});

router.get('/api/cms/blogs', async (req, res, next) => {
  try {
    const now = new Date();
    const blogs = await CmsBlog.find({
      $or: [{ status: 'PUBLISHED' }, { status: 'SCHEDULED', publishAt: { $lte: now } }]
    })
      .sort({ publishedAt: -1, createdAt: -1 }).lean();
    res.json({ status: true, blogs });
  } catch (error) { next(error); }
});

router.get('/api/cms/blogs/:slug', async (req, res, next) => {
  try {
    const now = new Date();
    const blog = await CmsBlog.findOne({
      slug: req.params.slug,
      $or: [{ status: 'PUBLISHED' }, { status: 'SCHEDULED', publishAt: { $lte: now } }]
    }).lean();
    if (!blog) return res.status(404).json({ status: false, message: 'Article not found' });
    res.json({ status: true, blog });
  } catch (error) { next(error); }
});

router.get('/api/cms/pages', async (req, res, next) => {
  try {
    const pages = await CmsStaticPage.find({ status: 'PUBLISHED' })
      .select('title slug pageType').sort({ title: 1 }).lean();
    res.json({ status: true, pages });
  } catch (error) { next(error); }
});

router.get('/api/cms/pages/:slug', async (req, res, next) => {
  try {
    const page = await CmsStaticPage.findOne({ slug: req.params.slug, status: 'PUBLISHED' }).lean();
    if (!page) return res.status(404).json({ status: false, message: 'Page not found' });
    res.json({ status: true, page });
  } catch (error) { next(error); }
});

router.get('/api/blogs', async (req, res, next) => {
  try { res.json({ status: true, blogs: await blogModule.find().sort({ createdAt: -1 }) }); }
  catch (error) { next(error); }
});
router.get('/api/blogs/:link', async (req, res, next) => {
  try {
    const title = req.params.link.replace(/-/g, ' ').trim();
    const blog = await blogModule.findOne({ pagelink: new RegExp(title, 'i') });
    if (!blog) return res.status(404).json({ status: false, message: 'Article not found' });
    res.json({ status: true, blog });
  } catch (error) { next(error); }
});
router.get('/api/home', Userroute.homepage);
router.get('/api/catalog', async (req, res, next) => {
  try {
    const [categories, products] = await Promise.all([
      categoryModule.find({}),
      Product.find({ productStatus: 1 }).select("-costPrice")
    ]);
    res.json({ status: true, categories, products });
  } catch (error) { next(error); }
});
router.get('/api/checkout-settings', async (req, res, next) => {
  try {
    const settings = await siteSetting.findOne({});
    res.json({ status: true, Gst: settings?.tax_Rate || 0, Shipping: settings?.ShippingCharge || 0, razorpayKeyId: process.env.RAZORPAY_KEY_ID || '' });
  } catch (error) { next(error); }
});
router.get('/api/faqs', async (req, res, next) => {
  try { res.json({ status: true, faqs: await faqModule.find().sort({ createdAt: -1 }) }); }
  catch (error) { next(error); }
});
router.get('/api/marketing/rewards', UserMarketingController.getRewards);
router.get('/api/marketing/referral', userauth, UserMarketingController.getReferralSummary);
router.post('/api/marketing/apply-coupon', userauth, UserMarketingController.applyCoupon);
router.get('/api/product/:category/:pagelink', async (req, res, next) => {
  try {
    const product = await Product.findOne({ pagelink: req.params.pagelink.trim().toLowerCase(), productStatus: 1 }).select("-costPrice");
    if (!product) return res.status(404).json({ status: false, message: 'Product not found' });
    res.json({ status: true, product });
  } catch (error) { next(error); }
});
router.get('/products/:productId/reviews', optionalAuth, ReviewController.listProductReviews);
router.post('/products/:productId/reviews', userauth, ReviewController.createProductReview);
router.get('/api/auth/me', userauth, Userroute.getCurrentUser);
router.post('/api/auth/logout', userauth, Userroute.logout);
router.get('/api/account/deletion-request', userauth, async (req, res, next) => {
  try {
    const request = await getOpenDeletionRequest(res.locals.user_id);
    return res.json({ status: true, request });
  } catch (error) { return next(error); }
});
router.post('/api/account/deletion-request', userauth, async (req, res, next) => {
  try {
    const request = await submitDeletionRequest(res.locals.user_id);
    return res.json({ status: true, request });
  } catch (error) { return next(error); }
});
router.get('/api/v1/ai/config', publicConfig);
router.post('/api/v1/ai/events', require('../services/aiFunnel').recordEvent);
router.get('/api/ai/look-recipes', requireEnabled('look'), LookRecipes.publicList);
router.post('/api/ai/look-recipes/:slug/kit', userauth, requireEnabled('look'), LookRecipes.addKit);
router.get('/api/ai/shades', requireEnabled('look'), StorefrontShades.list);
router.get('/api/ai/analyses', userauth, aiAnalysisController.list);
router.delete('/api/ai/analyses', userauth, aiAnalysisController.removeAll);
router.post('/api/ai/analyses/:id/feedback', userauth, aiAnalysisController.submitFeedback);

router.get('/', Userroute.homepage);
router.get('/Userroute', Userroute.homepage);
router.get('/blog', async (req, res, next) => {
  try { res.json({ status: true, blogs: await blogModule.find().sort({ createdAt: -1 }) }); }
  catch (error) { next(error); }
});
router.get('/blog/:link', async (req, res, next) => {
  try {
    const title = req.params.link.replace(/-/g, ' ').trim();
    const blog = await blogModule.findOne({ pagelink: new RegExp(title, 'i') });
    if (!blog) return res.status(404).json({ status: false, message: 'Article not found' });
    res.json({ status: true, blog });
  } catch (error) { next(error); }
});
router.get('/faq', async (req, res, next) => {
  try { res.json({ status: true, faqs: await faqModule.find().sort({ createdAt: -1 }) }); }
  catch (error) { next(error); }
});
router.get('/offers', Userroute.offerPage);
router.get('/profile', userauth, Userroute.getProfile);
router.get('/my-orders', userauth, Userroute.getuserorders);
router.post('/api/v1/orders/:id/cancel', userauth, require('../services/orderCancellation').customerCancel);
router.get('/my-address', userauth, Userroute.getAddresses);
router.get('/cart', Userroute.viewcart);
router.get('/shipping', async (req, res, next) => {
  try { const settings = await siteSetting.findOne({}); res.json({ status: true, Gst: settings?.tax_Rate || 0, Shipping: settings?.ShippingCharge || 0, razorpayKeyId: process.env.RAZORPAY_KEY_ID || '' }); }
  catch (error) { next(error); }
});
router.get('/category/:categoryname', (req, res, next) => { req.query.categoryname = req.params.categoryname.replace(/-/g, ' '); return Userroute.Category(req, res, next); });
router.get('/haircare', (req, res) => Userroute.searchItem({ query: { q: 'hair' } }, res));




// router.get('/my-wishlist', userauth, Userroute.getWishlist);
// router.post('/addWhislist', userauth, Userroute.addWhislist);
// router.post('/removeFromWishlist', userauth, Userroute.removeFromWhislist);
// router.get('/getWishlist', userauth, Userroute.getWishlist);



router.post('/addinfluencer', Userroute.influencer);
router.post("/addcart", userauth, Userroute.addcart);
router.get('/search', Userroute.searchItem);
router.get('/viewcart', Userroute.viewcart);
router.post('/deletecart', userauth, Userroute.deletecart);
router.get('/productcategory', Userroute.prodcutcategory);
router.get('/subcategorydetails', Userroute.subcategorydetails);
router.get('/categories', Userroute.getCategories);
router.get('/othercategories', Userroute.getotherCategories);
router.get('/subcategorydata/:id', Userroute.subcategorydata);


router.get('/products/:subCategoryId', Userroute.getProducts);
router.post('/updateProfile', userauth, Userroute.updateProfile);
router.get('/getProfile', userauth, Userroute.getProfile);
router.post('/addAddress', userauth, Userroute.addAddress);
router.put('/updateAddress/:id', userauth, Userroute.updateAddress);
router.get('/skincaredetails', Userroute.skincaredetails);
router.get('/getAddresses', userauth, Userroute.getAddresses);
router.get('/getAddress/:id', userauth, Userroute.getAddress);
router.delete('/deleteAddress/:id', userauth, Userroute.deleteAddress);
router.get('/product/:category/:pagelink', Userroute.preview);
router.post('/addquantity', userauth, Userroute.addquantity);
router.get('/Category', Userroute.Category);
router.post('/placeorder', userauth, Userroute.placeorder);
router.get('/offerPage', Userroute.offerPage);
router.get('/newOffer', Userroute.newOffer);
router.get('/bestSeller', Userroute.bestSeller);


router.post('/order', userauth, paymentController.order);
router.post('/verify-payment', userauth, paymentController.verify);
router.get('/getuserorders', userauth, Userroute.getuserorders);
router.post('/setOrderSession', (req, res) => {
  req.session.isOrderProcess = req.body.processOrder || false;
  res.json({ success: true });
});
router.post('/checkProductAvailability', Userroute.checkProductAvailability);
router.post('/applyCoupon', Userroute.applycoupon);
router.get('/influncerCouponCode', userauth, Userroute.influncerCouponCode);
router.post('/applyForInfluencer', userauth, Userroute.applyForInfluencer);
router.get('/searchCategories', Userroute.getSearchCategories);
router.get('/getSocialMedialinks', Userroute.getSocialMedialinks);
router.get('/gettrendingCategory', Userroute.gettrendingCategory);
router.get('/siteAddress', Userroute.siteAddress);
router.post('/add-to-sitemap', require('../Middleware/adminAuth'), Userroute.addtositemap);
router.post('/edit-sitemap', require('../Middleware/adminAuth'), Userroute.edittimestamp)
router.post('/delete-sitemap', require('../Middleware/adminAuth'), Userroute.deletesitemap)


router.post("/product-offer", Userroute.getProductOffer);
router.get('/products', Userroute.prodcutcategory);


router.get("/api/auth/google", AuthController.googleChallenge);
router.post("/api/auth/google", AuthController.googleLogin);
router.post("/login", AuthController.login);
router.post("/register", AuthController.register);
router.post("/verifyOTP", AuthController.verifyOTP);
router.post("/resendOTP", AuthController.resendOTP);
router.post("/forgot-password", AuthController.forgotPassword);
router.post("/reset-password", AuthController.resetPassword);
function requireAnalysisConsent(req, res, next) {
  if (req.body?.consent !== "true") {
    return res.status(400).json({ success: false, message: "Consent is required to analyze a face image." });
  }
  if (req.body.saveResult === "true" && !req.authUserId) {
    return res.status(401).json({ success: false, message: "Sign in to save your analysis." });
  }
  return next();
}

router.post("/skinAnalyze", requireEnabled("skin"), optionalAuth, skinMediaUpload, requireAnalysisConsent, AiController.SkinAnalyze);
router.post("/skinAnalyze/follow-up", requireEnabled("skin"), optionalAuth, AiController.finishSkinFollowUp);
router.post("/makeupBaseAnalyze", requireEnabled("look"), optionalAuth, aiMediaUpload, requireAnalysisConsent, AiController.MakeupAnalyze);
router.post("/Wishlist", userauth, Userroute.Wishlist);
router.post("/cart", userauth, Userroute.cart);




router.post("/create-order", userauth, paymentController.createOrder);
router.post("/verify-payments", userauth, paymentController.verifyPayment);
router.post("/past-orders", userauth, paymentController.pastOrder);
const returnPhotos = multer({
  storage: multer.memoryStorage(),
  limits: { files: 3, fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)
    ? null : new Error("Photos must be JPEG, PNG or WebP."), true),
}).array("photos", 3);
router.post("/return-Orders", userauth, (req, res, next) => returnPhotos(req, res, (error) => {
  if (!error) return next();
  const message = error instanceof multer.MulterError
    ? (error.code === "LIMIT_FILE_SIZE" ? "Each photo must be 8 MB or smaller." : "Attach up to 3 photos.")
    : error.message;
  return res.status(400).json({ status: false, message });
}), paymentController.returnOrders);


router.get("/delivery-history/:orderId", userauth, paymentController.getDeliveryHistory);
router.get("/all-deliveries", adminAuth, CheckAdminPermission("ORDERS", "view"), paymentController.getAllDeliveries);
router.get("/delivery/:orderId", userauth, paymentController.getDeliveryByOrderId);
router.get("/user-deliveries/:userid", userauth, paymentController.getUserDeliveries);
router.post("/update-delivery/:orderId", adminAuth, CheckAdminPermission("ORDERS", "edit"), paymentController.updateDeliveryStatus);
router.post("/update-tracking/:orderId", adminAuth, CheckAdminPermission("ORDERS", "edit"), paymentController.updateTrackingDetails);
router.post("/create-delivery", adminAuth, CheckAdminPermission("ORDERS", "edit"), paymentController.createDelivery);
router.delete("/delete-delivery/:orderId", adminAuth, CheckAdminPermission("ORDERS", "delete"), paymentController.deleteDelivery);




module.exports = router;
