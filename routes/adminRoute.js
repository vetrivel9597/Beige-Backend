const AISafety = require("../Controllers/AdminController/AISafetyController");
const LookRecipes = require("../Controllers/LookRecipesController");
const express = require("express");
const router = express.Router();
const adminControllers = require("../Controllers/adminController");
const adminAuth = require("../Middleware/adminAuth");
const requireAdminRole = require("../Middleware/adminRole");
//const { uploads } = require("../cloudinary/storage");
//const uploads = require("../middleware/uploads");
const { uploads, cmsUploads } = require("../cloudinary/storage");

const Sidebarcontroller = require("../Controllers/AdminController/Sidebarcontroller");
const dashboardController = require("../Controllers/AdminController/dashboardController");
const Auth = require("../Controllers/AdminController/AdminController");
const AuthAdmin = require("../Middleware/AuthAdmin");
const ProductController = require("../Controllers/AdminController/ProductController");
const CategoryController = require("../Controllers/AdminController/CategoryController");
const ProductBasicsController = require("../Controllers/AdminController/ProductBasicsController");
const ProductPricing = require("../Controllers/AdminController/ProductPricingController");
const ProductMedia = require("../Controllers/AdminController/ProductMediaController");
const ShadeController = require("../Controllers/AdminController/ShadeController");
const ProductVariant = require("../Controllers/AdminController/ProductVariantController");
const ProductIngredients = require("../Controllers/AdminController/ProductIngredientsController");
const ProductAiTags = require("../Controllers/AdminController/ProductAiTagsController");
const CollectionController = require("../Controllers/AdminController/CollectionController");
const InventoryController = require("../Controllers/AdminController/InventoryController");
const WarehouseController = require("../Controllers/AdminController/WarehouseController");
const SubAdminController = require("../Controllers/AdminController/SubAdminController");
const stockAdjustmentController = require("../Controllers/AdminController/stockAdjustmentController");
const expiryController = require("../Controllers/AdminController/expiryController");
const OrderController = require("../Controllers/AdminController/OrderController");
const ReturnController = require("../Controllers/AdminController/ReturnController");
const PaymentController = require("../Controllers/AdminController/PaymentDetail");
const CustomerController = require("../Controllers/AdminController/CustomerController");
const ReviewController = require("../Controllers/AdminController/ReviewController");
const MarketingController = require("../Controllers/AdminController/MarketingController");
const CheckAdminPermission = require("../Middleware/CheckAdminPermission");
const ContentController = require("../Controllers/AdminController/ContentController");
const notificationController = require("../Controllers/AdminController/NotificationController");
const ReportsController = require("../Controllers/AdminController/ReportsController");
const SettingsController = require("../Controllers/AdminController/SettingsController");
const AuditLogController = require("../Controllers/AdminController/AuditLogController");


router.get("/auth/me", adminAuth, (req, res) => {
  const admin = res.locals.admin;
  return res.json({
    status: true,
    user: {
      id: String(admin._id),
      email: admin.email,
      role: admin.role || "super_admin",
    },
  });
});
router.post("/admin-auth", adminAuth, (req, res) => {
  try {
    res.send({ status: true, message: "Admin verified" });
  } catch (error) {
    res.send({ status: false, message: "Something went wrong..!" });
  }
});
router.post(
  "/admin-create",
  adminAuth,
  requireAdminRole(),
  adminControllers.create,
);
//router.post('/admin-login', adminControllers.login)
//router.post("/admin-forget-password", adminControllers.forgetpass)
//router.post("/admin-reset-password", adminControllers.resetpass)
router.post(
  "/blogUpdate",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("BlogImage"),
  adminControllers.blogUpdate,
);
router.post(
  "/faqUpdate",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.faqUpdate,
);
router.post(
  "/addCategories",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("Images"),
  adminControllers.addCategories,
);
router.get(
  "/getblog",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getbloglist,
);
router.get(
  "/getcategories",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getcategories,
);
router.get(
  "/userlist",
  adminAuth,
  requireAdminRole("support"),
  adminControllers.getuserlist,
);
router.post(
  "/add&update-productData",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.fields([{ name: "media", maxCount: 10 }]),
  adminControllers.productData,
);
router.post(
  "/influencerUpdate",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.updateInfluencer,
);
router.post(
  "/delete-productData",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.productDelete,
);
router.get(
  "/getstockproduct",
  adminAuth,
  requireAdminRole("catalog_manager", "order_manager"),
  adminControllers.getStockProduct,
);
//router.get('/getproduct', adminAuth, requireAdminRole('catalog_manager'), adminControllers.getProduct)
router.get(
  "/getinfluencer",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getInfluencer,
);
router.get(
  "/getorders",
  adminAuth,
  requireAdminRole("order_manager"),
  adminControllers.getOrders,
);
router.get(
  "/sellproduct",
  adminAuth,
  requireAdminRole("order_manager"),
  adminControllers.Sellproduct,
);
router.post(
  "/blogdelete",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.BlogdataDelete,
);
router.post(
  "/quantityUpdate",
  adminAuth,
  requireAdminRole("catalog_manager", "order_manager"),
  adminControllers.QuantityUpdate,
);
router.post(
  "/addSiteSetting",
  adminAuth,
  requireAdminRole(),
  adminControllers.addSiteSetting,
);
router.get(
  "/getsiteSetting",
  adminAuth,
  requireAdminRole(),
  adminControllers.getSiteSetting,
);
router.get(
  "/getfaq",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getFaq,
);
router.post(
  "/createCoupon",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.createCoupon,
);
router.post(
  "/addDeliveryDetails",
  adminAuth,
  requireAdminRole("order_manager"),
  adminControllers.DeliveryDetails,
);
router.post(
  "/addSocialMedialinks",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.addSocialMedialinks,
);
router.get(
  "/getSocialMedialinks",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getSocialMedialinks,
);
router.get("/siteAddress", adminControllers.siteAddress);
router.post(
  "/addhomecontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("categoryImage"),
  adminControllers.createhomecontent,
);
router.get(
  "/gethomecontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.gethomecontent,
);
router.get(
  "/edithomedatacontent/:id",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.Categorycontentedit,
);
router.post(
  "/homecontentupdate",
  uploads.single("categoryImage"),
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.Categorycontentupdate,
);
router.post(
  "/Categorycontentdelete",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.Categorycontentdelete,
);
router.post(
  "/addTrendingcontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("subCategoryVideo"),
  adminControllers.addTrendingcontent,
);
router.get(
  "/getTrendingcontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getTrendingcontent,
);
router.post(
  "/deletTrendingCat",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.deletTrendingCat,
);
router.get(
  "/editTrendingcontent/:id",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.editTrendingcontent,
);
router.post(
  "/updateTrendingcat",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("video"),
  adminControllers.updateTrendingcat,
);
router.post(
  "/addAddressSetting",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.addAddressSetting,
);
router.get(
  "/getAddressSetting",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getAddressSetting,
);
router.post(
  "/addbannercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("categoryImage"),
  adminControllers.addbannercontent,
);
router.get(
  "/getbannercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getbannercontent,
);
router.post(
  "/deletebannercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.deletebannercontent,
);
router.get(
  "/editbannercontent/:id",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.editbannercontent,
);
router.post(
  "/updatebannnercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("categoryImage"),
  adminControllers.updatebannnercontent,
);
router.post(
  "/addoffercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("categoryImage"),
  adminControllers.addoffercontent,
);
router.post(
  "/addcategorypagebanner",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("categorypagebannerimage"),
  adminControllers.addcategorypagebanner,
);
router.get(
  "/getcategorypagebanner",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getcategorypagebanner,
);
router.get(
  "/editcategorypagebanner/:id",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.geteditcategorypagebanner,
);
router.post(
  "/updatecategorypagebanner",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("categorypagebannerImage"),
  adminControllers.updatecategorypagebanner,
);
router.post(
  "/deletecategorypagebanner",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.deletecategorypagebanner,
);
router.get(
  "/getoffercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.getoffercontent,
);
router.get(
  "/editoffercontent/:id",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.editoffercontent,
);
router.post(
  "/updateoffercontent",
  uploads.single("categoryImage"),
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.updateoffercontent,
);
router.post(
  "/deleteoffercontent",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.deleteoffercontent,
);
router.post(
  "/pageCreate",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("pageimage"),
  adminControllers.pageCreate,
);
router.post(
  "/pageUpdate",
  adminAuth,
  requireAdminRole("catalog_manager"),
  uploads.single("pageimage"),
  adminControllers.pageupdate,
);
router.post(
  "/pageDelete",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.pagedelete,
);
router.get(
  "/pagedetails",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.pagedetails,
);
router.get(
  "/pagedetail/:pageid",
  adminAuth,
  requireAdminRole("catalog_manager"),
  adminControllers.seperatepagedetail,
);

router.post("/admin-register", AuthAdmin, requireAdminRole(), Auth.adminRegister);
router.post("/admin-login", Auth.adminLogin);
router.post("/admin-login/verify", Auth.verifyAdminLogin);
router.post("/admin-forget-password", Auth.adminForgetPassword);
router.post("/admin-verify-otp", Auth.adminVerifyOtp);
router.post("/admin-reset-password", Auth.adminResetPassword);

router.post("/admin-logout", AuthAdmin, Auth.adminLogout);
router.post("/admin-change-password", AuthAdmin, Auth.adminChangePassword);
router.get("/admin-profile", AuthAdmin, Auth.getAdminProfile);
router.get("/admin-check-auth", AuthAdmin, Auth.checkAdminAuth);

router.get("/dashboard", AuthAdmin, CheckAdminPermission("DASHBOARD", "view"), dashboardController.dashboard);
router.get("/sidebar-modules", AuthAdmin, Sidebarcontroller.sidebarModules);

router.get("/getproduct", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductController.getProducts);
router.delete("/deleteproduct/:id", AuthAdmin, CheckAdminPermission("PRODUCT", "delete"), ProductController.deleteProduct);
router.patch(
  "/bulk-update-status",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductController.bulkUpdateStatus,
);
router.patch(
  "/bulk-update-category",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductController.bulkUpdateCategory,
);
router.post("/bulk-import", AuthAdmin, CheckAdminPermission("PRODUCT", "create"), ProductController.bulkImport);
router.post(
  "/createproduct",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  uploads.single("image"),
  ProductController.createProduct,
);
router.get("/getproduct/:id", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductController.getSingleProduct);

router.post(
  "/add-category", AuthAdmin, CheckAdminPermission("CATEGORY", "create"),
  uploads.single("image"),
  CategoryController.addCategory,
);
router.get("/get-categories", AuthAdmin, CheckAdminPermission("CATEGORY", "view"), CategoryController.getCategories);
router.post(
  "/create-category",
  AuthAdmin, CheckAdminPermission("CATEGORY", "create"),
  uploads.single("image"),
  CategoryController.createCategory,
);
router.put(
  "/update-category/:id",
  AuthAdmin, CheckAdminPermission("CATEGORY", "edit"),
  uploads.single("image"),
  CategoryController.updateCategory,
);
router.delete(
  "/delete-category/:id",
  AuthAdmin, CheckAdminPermission("CATEGORY", "delete"),
  CategoryController.deleteCategory,
);

router.get(
  "/get-collections",
  AuthAdmin, CheckAdminPermission("COLLECTION", "view"),
  CollectionController.getAllCollections,
);
router.get(
  "/get-collection/:id",
  AuthAdmin, CheckAdminPermission("COLLECTION", "view"),
  CollectionController.getSingleCollection,
);
router.post(
  "/create-collection",
  AuthAdmin, CheckAdminPermission("COLLECTION", "create"),
  uploads.single("image"),
  CollectionController.createCollection,
);
router.put(
  "/update-collection/:id",
  AuthAdmin, CheckAdminPermission("COLLECTION", "edit"),
  uploads.single("image"),
  CollectionController.updateCollection,
);
router.delete(
  "/delete-collection/:id",
  AuthAdmin, CheckAdminPermission("COLLECTION", "delete"),
  CollectionController.deleteCollection,
);

router.post(
  "/createproduct-basics",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  ProductBasicsController.createProductBasics,
);
router.get(
  "/getproduct-basics/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductBasicsController.getSingleProductBasics,
);
router.put(
  "/updateproduct-basics/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductBasicsController.updateProductBasics,
);
router.get(
  "/getproduct-basics",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductBasicsController.getAllProductBasics,
);
router.get(
  "/getproduct-basics-by-product/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductBasicsController.getProductBasicsByProductId,
);
router.delete(
  "/deleteproduct-basics/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "delete"),
  ProductBasicsController.deleteProductBasics,
);

router.post(
  "/createproduct-pricing",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  ProductPricing.createProductPricing,
);
router.get(
  "/getproduct-pricing",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductPricing.getAllProductPricing,
);
router.put(
  "/updateproduct-pricing/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductPricing.updateProductPricing,
);
router.delete(
  "/deleteproductpricing/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "delete"),
  ProductPricing.deleteProductPricing,
);

router.post(
  "/createproduct-media",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  ProductMedia.uploadProductImages,
  ProductMedia.createProductMedia,
);
router.get("/getproduct-media-list", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductMedia.getAllProductMedia);
router.get("/getproduct-media", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductMedia.getProductMedia);
router.get(
  "/getproduct-media/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductMedia.getProductMedia,
);
router.put(
  "/updateproduct-media/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductMedia.uploadProductImages,
  ProductMedia.updateProductMedia,
);

router.post(
  "/createproduct-variant",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  ProductVariant.createProductVariant,
);
router.get(
  "/getproduct-variant",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductVariant.getAllProductVariants,
);
router.get(
  "/getproduct-variant/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductVariant.getProductVariantsByProductId,
);
router.put(
  "/updateproduct-variant/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductVariant.updateProductVariant,
);
router.delete(
  "/deleteproduct-variant/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "delete"),
  ProductVariant.deleteProductVariant,
);

router.use("/api/admin/v1/ai", require("./aiAdminRoute"));

router.get("/ai-safety-rules", AuthAdmin, CheckAdminPermission("AI_SAFETY", "view"), AISafety.getRules);

router.get("/look-recipes", AuthAdmin, CheckAdminPermission("LOOK_AI", "view"), LookRecipes.adminList);
router.post("/look-recipes", AuthAdmin, CheckAdminPermission("LOOK_AI", "create"), LookRecipes.save);
router.put("/look-recipes/:id", AuthAdmin, CheckAdminPermission("LOOK_AI", "edit"), LookRecipes.save);

router.get("/shades", AuthAdmin, CheckAdminPermission("SHADES", "view"), ShadeController.list);
router.post("/shades/measure", AuthAdmin, CheckAdminPermission("SHADES", "view"), ShadeController.upload, ShadeController.measure);
router.get("/shades/:id", AuthAdmin, CheckAdminPermission("SHADES", "view"), ShadeController.get);
router.post("/shades", AuthAdmin, CheckAdminPermission("SHADES", "create"), ShadeController.upload, ShadeController.create);
router.put("/shades/:id", AuthAdmin, CheckAdminPermission("SHADES", "edit"), ShadeController.upload, ShadeController.update);
router.delete("/shades/:id", AuthAdmin, CheckAdminPermission("SHADES", "delete"), ShadeController.remove);

router.post(
  "/createproduct-ingredients",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  ProductIngredients.createProductIngredients,
);
router.get("/getproduct-ingredients", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductIngredients.getAllProductIngredients);
router.get(
  "/getproduct-ingredients/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "view"),
  ProductIngredients.getProductIngredients,
);
router.put(
  "/updateproduct-ingredients/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductIngredients.updateProductIngredients,
);
router.delete(
  "/deleteproduct-ingredients/:id",
  AuthAdmin, CheckAdminPermission("PRODUCT", "delete"),
  ProductIngredients.deleteProductIngredients,
);

router.post(
  "/createproduct-ai-tags",
  AuthAdmin, CheckAdminPermission("PRODUCT", "create"),
  ProductAiTags.createProductAiTags,
);
router.get("/ai-tag-options", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductAiTags.getTagOptions);
router.get("/getproduct-ai-tags", AuthAdmin, CheckAdminPermission("PRODUCT", "view"), ProductAiTags.getAllProductAiTags);
router.put(
  "/updateproduct-ai-tags/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "edit"),
  ProductAiTags.updateProductAiTags,
);
router.delete(
  "/deleteproduct-ai-tags/:productId",
  AuthAdmin, CheckAdminPermission("PRODUCT", "delete"),
  ProductAiTags.deleteProductAiTags,
);

router.get("/get-inventory-variants/:productId", AuthAdmin, CheckAdminPermission("INVENTORY", "view"), InventoryController.getVariants);
router.get("/get-inventory", AuthAdmin, CheckAdminPermission("INVENTORY", "view"), InventoryController.getInventory);
router.get(
  "/get-inventory/:id",
  AuthAdmin, CheckAdminPermission("INVENTORY", "view"),
  InventoryController.getInventoryById,
);
router.post("/receive-stock", AuthAdmin, CheckAdminPermission("INVENTORY", "create"), InventoryController.receiveStock);
router.put(
  "/update-inventory/:id",
  AuthAdmin, CheckAdminPermission("INVENTORY", "edit"),
  InventoryController.updateInventory,
);
router.delete(
  "/delete-inventory/:id",
  AuthAdmin, CheckAdminPermission("INVENTORY", "delete"),
  InventoryController.deleteInventory,
);
router.post("/adjust-stock", AuthAdmin, CheckAdminPermission("INVENTORY", "edit"), InventoryController.adjustStock);
router.get(
  "/get-adjustment-logs",
  AuthAdmin, CheckAdminPermission("INVENTORY", "view"),
  InventoryController.getAdjustmentLogs,
);

router.get(
  "/warehouse/get-warehouses",
  AuthAdmin, CheckAdminPermission("WAREHOUSE", "view"),
  WarehouseController.getWarehouses,
);
router.get(
  "/warehouse/get-warehouse/:id",
  AuthAdmin, CheckAdminPermission("WAREHOUSE", "view"),
  WarehouseController.getWarehouseById,
);
router.post(
  "/warehouse/create-warehouse",
  AuthAdmin, CheckAdminPermission("WAREHOUSE", "create"),
  WarehouseController.createWarehouse,
);
router.put(
  "/warehouse/update-warehouse/:id",
  AuthAdmin, CheckAdminPermission("WAREHOUSE", "edit"),
  WarehouseController.updateWarehouse,
);
router.put(
  "/warehouse/set-default/:id",
  AuthAdmin, CheckAdminPermission("WAREHOUSE", "edit"),
  WarehouseController.setDefaultWarehouse,
);
router.delete(
  "/warehouse/delete-warehouse/:id",
  AuthAdmin, CheckAdminPermission("WAREHOUSE", "delete"),
  WarehouseController.deleteWarehouse,
);

router.post("/create-admin", AuthAdmin, requireAdminRole(), SubAdminController.createAdmin);
router.get("/get-modules", AuthAdmin, requireAdminRole(), SubAdminController.getModules);
router.get("/role-presets", AuthAdmin, requireAdminRole(), SubAdminController.getRolePresets);
router.get("/view-admin", AuthAdmin, requireAdminRole(), SubAdminController.viewAdmins);
router.get("/get-admin/:id", AuthAdmin, requireAdminRole(), SubAdminController.getAdminById);
router.put("/update-admin/:id", AuthAdmin, requireAdminRole(), SubAdminController.updateAdmin);
router.delete("/delete-admin/:id", AuthAdmin, requireAdminRole(), SubAdminController.deleteAdmin);
const StaffSecurity = require("../Controllers/AdminController/StaffSecurityController");
router.get("/sessions/me", AuthAdmin, StaffSecurity.mySessions);
router.delete("/sessions/me/:sid", AuthAdmin, StaffSecurity.endMySession);
router.get("/staff/:id/sessions", AuthAdmin, requireAdminRole(), StaffSecurity.staffSessions);
router.delete("/staff/:id/sessions", AuthAdmin, requireAdminRole(), StaffSecurity.endAllStaffSessions);
router.delete("/staff/:id/sessions/:sid", AuthAdmin, requireAdminRole(), StaffSecurity.endStaffSession);
router.post("/staff/:id/force-password-reset", AuthAdmin, requireAdminRole(), StaffSecurity.forcePasswordReset);

router.get("/get-stock-movements", AuthAdmin, CheckAdminPermission("INVENTORY", "view"), stockAdjustmentController.getStockMovements);

router.get("/get-expiry-batches", AuthAdmin, CheckAdminPermission("INVENTORY", "view"), expiryController.getExpiryBatches);
router.get("/get-expiry-summary", AuthAdmin, CheckAdminPermission("INVENTORY", "view"), expiryController.getExpirySummary);
router.put("/mark-batch-expired/:id", AuthAdmin, CheckAdminPermission("INVENTORY", "edit"), expiryController.markBatchExpired);

router.get("/orders/get-orders", AuthAdmin, CheckAdminPermission("ORDERS", "view"), OrderController.getOrders);
router.get("/orders/get-order/:id", AuthAdmin, CheckAdminPermission("ORDERS", "view"), OrderController.getOrder);
router.post("/orders/confirm/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.confirmOrder);
router.post("/orders/pack/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.packOrder);
router.post("/orders/bulk/pack", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.bulkPack);
router.post("/orders/bulk/ship", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.bulkShip);
router.post("/orders/bulk/packing-slips", AuthAdmin, CheckAdminPermission("ORDERS", "view"), OrderController.bulkPackingSlips);
router.post(
  "/orders/create-shipment/:id",
  AuthAdmin, CheckAdminPermission("ORDERS", "edit"),
  OrderController.createShipment,
);
router.post("/orders/deliver/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.deliverOrder);
router.post("/orders/cancel/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.cancelOrder);
router.post("/orders/out-for-delivery/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.outForDelivery);
router.post("/orders/rto/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.returnToOrigin);
router.post("/orders/:id/refund/retry", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.retryCancelRefund);
router.post("/orders/:id/resend-confirmation", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.resendConfirmation);
router.post("/orders/add-note/:id", AuthAdmin, CheckAdminPermission("ORDERS", "edit"), OrderController.addOrderNote);
router.get("/orders/invoice/:id", AuthAdmin, CheckAdminPermission("ORDERS", "view"), OrderController.getOrderInvoice);
router.get(
  "/orders/packing-slip/:id",
  AuthAdmin, CheckAdminPermission("ORDERS", "view"),
  OrderController.getPackingSlip,
);

router.get("/get-returns", AuthAdmin, CheckAdminPermission("RETURNS", "view"), ReturnController.getReturns);
router.get("/get-return/:id", AuthAdmin, CheckAdminPermission("RETURNS", "view"), ReturnController.getReturn);
router.put("/approve-return/:id", AuthAdmin, CheckAdminPermission("RETURNS", "edit"), ReturnController.approveReturn);
router.put("/reject-return/:id", AuthAdmin, CheckAdminPermission("RETURNS", "edit"), ReturnController.rejectReturn);
router.post(
  "/schedule-return-pickup/:id",
  AuthAdmin, CheckAdminPermission("RETURNS", "edit"),
  ReturnController.scheduleReturnPickup,
);
router.put("/receive-return/:id", AuthAdmin, CheckAdminPermission("RETURNS", "edit"), ReturnController.receiveReturn);
router.get("/return-restock-warehouses", AuthAdmin, CheckAdminPermission("RETURNS", "edit"), ReturnController.listRestockWarehouses);
router.post(
  "/issue-return-refund/:id",
  AuthAdmin, CheckAdminPermission("RETURNS", "edit"),
  ReturnController.issueReturnRefund,
);

router.get("/payments", AuthAdmin, CheckAdminPermission("PAYMENTS", "view"), PaymentController.getPayments);
router.get("/payments/:id", AuthAdmin, CheckAdminPermission("PAYMENTS", "view"), PaymentController.getPaymentById);
router.get("/refunds", AuthAdmin, CheckAdminPermission("PAYMENTS", "view"), PaymentController.getRefunds);
router.get("/settlements", AuthAdmin, CheckAdminPermission("PAYMENTS", "view"), PaymentController.getSettlements);
router.post("/settlements/sync", AuthAdmin, CheckAdminPermission("PAYMENTS", "edit"), PaymentController.syncSettlements);
router.get("/failed-payments", AuthAdmin, CheckAdminPermission("PAYMENTS", "view"), PaymentController.getFailedPayments);

router.get(
  "/customers/privacy/download/:token",
  CustomerController.downloadExport,
);
router.get("/customers", AuthAdmin, CheckAdminPermission("CUSTOMERS", "view"), CustomerController.getCustomers);
router.get("/customers/:id", AuthAdmin, CheckAdminPermission("CUSTOMERS", "view"), CustomerController.getCustomerById);
router.post(
  "/customers/:id/block",
  AuthAdmin, CheckAdminPermission("CUSTOMERS", "edit"),
  CustomerController.blockCustomer,
);
router.post(
  "/customers/:id/unblock",
  AuthAdmin, CheckAdminPermission("CUSTOMERS", "edit"),
  CustomerController.unblockCustomer,
);
router.post(
  "/customers/:id/reset-password",
  AuthAdmin, CheckAdminPermission("CUSTOMERS", "edit"),
  CustomerController.sendResetPasswordLink,
);
router.post("/customers/:id/notes", AuthAdmin, CheckAdminPermission("CUSTOMERS", "edit"), CustomerController.addNote);
router.put("/customers/:id/tags", AuthAdmin, CheckAdminPermission("CUSTOMERS", "edit"), CustomerController.updateTags);
router.post(
  "/customers/:id/privacy/export",
  AuthAdmin, CheckAdminPermission("CUSTOMERS", "export"),
  CustomerController.requestDataExport,
);
router.get(
  "/customers/privacy/export/:requestId/status",
  AuthAdmin, CheckAdminPermission("CUSTOMERS", "view"),
  CustomerController.getDataExportStatus,
);
router.post(
  "/customers/:id/privacy/delete",
  AuthAdmin, CheckAdminPermission("CUSTOMERS", "delete"),
  CustomerController.requestAccountDeletion,
);

router.get("/reviews", AuthAdmin, CheckAdminPermission("REVIEWS", "view"), ReviewController.getAllReviews);
router.get("/reviews/:id", AuthAdmin, CheckAdminPermission("REVIEWS", "view"), ReviewController.getSingleReview);
router.patch("/reviews/approve/:id", AuthAdmin, CheckAdminPermission("REVIEWS", "edit"), ReviewController.approveReview);
router.patch("/reviews/reject/:id", AuthAdmin, CheckAdminPermission("REVIEWS", "edit"), ReviewController.rejectReview);
router.post("/reviews/reply/:id", AuthAdmin, CheckAdminPermission("REVIEWS", "edit"), ReviewController.replyToReview);
router.patch("/reviews/feature/:id", AuthAdmin, CheckAdminPermission("REVIEWS", "edit"), ReviewController.featureReview);
router.delete("/reviews/:id", AuthAdmin, CheckAdminPermission("REVIEWS", "delete"), ReviewController.deleteReview);

router.get(
  "/marketing/coupons",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getCoupons,
);
router.post(
  "/marketing/coupons",
  adminAuth,
  CheckAdminPermission("MARKETING", "create"),
  MarketingController.createCoupon,
);
router.get(
  "/marketing/coupons/:id",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getCouponById,
);
router.put(
  "/marketing/coupons/:id",
  adminAuth,
  CheckAdminPermission("MARKETING", "edit"),
  MarketingController.updateCoupon,
);
router.delete(
  "/marketing/coupons/:id",
  adminAuth,
  CheckAdminPermission("MARKETING", "delete"),
  MarketingController.deleteCoupon,
);
router.patch(
  "/marketing/coupons/:id/status",
  adminAuth,
  CheckAdminPermission("MARKETING", "edit"),
  MarketingController.updateCouponStatus,
);
router.get(
  "/marketing/coupons/:id/usage-report",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getCouponUsageReport,
);
router.get(
  "/marketing/offers",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getOffers,
);
router.post(
  "/marketing/offers",
  adminAuth,
  CheckAdminPermission("MARKETING", "create"),
  MarketingController.createOffer,
);
router.put(
  "/marketing/offers/:id",
  adminAuth,
  CheckAdminPermission("MARKETING", "edit"),
  MarketingController.updateOffer,
);
router.delete(
  "/marketing/offers/:id",
  adminAuth,
  CheckAdminPermission("MARKETING", "delete"),
  MarketingController.deleteOffer,
);
router.patch(
  "/marketing/offers/:id/status",
  adminAuth,
  CheckAdminPermission("MARKETING", "edit"),
  MarketingController.updateOfferStatus,
);
router.get(
  "/marketing/abandoned-carts",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getAbandonedCarts,
);
router.get(
  "/marketing/abandoned-carts/:id",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getAbandonedCartById,
);
router.post(
  "/marketing/abandoned-carts/:id/reminder",
  adminAuth,
  CheckAdminPermission("MARKETING", "edit"),
  MarketingController.sendAbandonedCartReminder,
);
router.get(
  "/marketing/referrals/settings",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getReferralSettings,
);
router.put(
  "/marketing/referrals/settings",
  adminAuth,
  CheckAdminPermission("MARKETING", "edit"),
  MarketingController.saveReferralSettings,
);
router.get(
  "/marketing/referrals",
  adminAuth,
  CheckAdminPermission("MARKETING", "view"),
  MarketingController.getReferrals,
);

router.get("/landing-page", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getLandingPage);
router.put("/landing-page", AuthAdmin, CheckAdminPermission("CMS", "edit"), ContentController.updateLandingPage);
router.get("/get-banners", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getBanners);
router.post(
  "/create-banner",
  AuthAdmin, CheckAdminPermission("CMS", "create"),
  cmsUploads.fields([
    { name: "desktopImage", maxCount: 1 },
    { name: "mobileImage", maxCount: 1 },
  ]),
  ContentController.createBanner,
);
router.put(
  "/update-banner/:id",
  AuthAdmin, CheckAdminPermission("CMS", "edit"),
  cmsUploads.fields([
    { name: "desktopImage", maxCount: 1 },
    { name: "mobileImage", maxCount: 1 },
  ]),
  ContentController.updateBanner,
);
router.delete("/delete-banner/:id", AuthAdmin, CheckAdminPermission("CMS", "delete"), ContentController.deleteBanner);
router.get("/get-blogs", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getBlogs);
router.get("/get-blog/:id", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getSingleBlog);
router.post(
  "/create-blog",
  AuthAdmin, CheckAdminPermission("CMS", "create"),
  cmsUploads.single("coverImage"),
  ContentController.createBlog,
);
router.put(
  "/update-blog/:id",
  AuthAdmin, CheckAdminPermission("CMS", "edit"),
  cmsUploads.single("coverImage"),
  ContentController.updateBlog,
);
router.delete("/delete-blog/:id", AuthAdmin, CheckAdminPermission("CMS", "delete"), ContentController.deleteBlog);
router.get("/get-pages", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getStaticPages);
router.get("/get-page/:id", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getSingleStaticPage);
router.post("/create-page", AuthAdmin, CheckAdminPermission("CMS", "create"), ContentController.createStaticPage);
router.put("/update-page/:id", AuthAdmin, CheckAdminPermission("CMS", "edit"), ContentController.updateStaticPage);
router.delete(
  "/delete-page/:id",
  AuthAdmin, CheckAdminPermission("CMS", "delete"),
  ContentController.deleteStaticPage,
);
router.get("/get-media", AuthAdmin, CheckAdminPermission("CMS", "view"), ContentController.getMedia);
router.post(
  "/upload-media",
  AuthAdmin, CheckAdminPermission("CMS", "create"),
  cmsUploads.single("image"),
  ContentController.uploadMedia,
);
router.delete("/delete-media/:id", AuthAdmin, CheckAdminPermission("CMS", "delete"), ContentController.deleteMedia);

/* -------------------------------------------------------
   NOTIFICATION MANAGEMENT
------------------------------------------------------- */

router.get(
  "/notifications/templates",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "view"),
  notificationController.getTemplates,
);
router.get(
  "/notifications/templates/:id",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "view"),
  notificationController.getTemplateById,
);
router.post(
  "/notifications/templates",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "edit"),
  notificationController.createTemplate,
);
router.put(
  "/notifications/templates/:id",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "edit"),
  notificationController.updateTemplate,
);

router.patch(
  "/notifications/templates/:id/status",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "edit"),
  notificationController.toggleTemplateStatus,
);

router.delete(
  "/notifications/templates/:id",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "delete"),
  notificationController.deleteTemplate,
);

router.get(
  "/notifications/logs",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "view"),
  notificationController.getDeliveryLogs,
);
router.post(
  "/notifications/send-test",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "edit"),
  notificationController.sendTestNotification,
);
router.get(
  "/notifications/stats",
  AuthAdmin, CheckAdminPermission("NOTIFICATIONS", "view"),
  notificationController.getNotificationStats,
);

router.get("/reports/sales", AuthAdmin, CheckAdminPermission("REPORTS", "view"), ReportsController.getSalesReport);
router.get("/reports/products", AuthAdmin, CheckAdminPermission("REPORTS", "view"), ReportsController.getProductsReport);
router.get("/reports/customers", AuthAdmin, CheckAdminPermission("REPORTS", "view"), ReportsController.getCustomersReport);
router.get("/reports/ai", AuthAdmin, CheckAdminPermission("REPORTS", "view"), ReportsController.getAIReport);
router.get("/reports/marketing", AuthAdmin, CheckAdminPermission("REPORTS", "view"), ReportsController.getMarketingReport);
router.get("/reports/gst", AuthAdmin, CheckAdminPermission("REPORTS", "view"), ReportsController.getGSTReport);

// Get all settings
router.get("/settings/get-settings", adminAuth, CheckAdminPermission("SETTINGS", "view"), SettingsController.getSettings);
router.put(
  "/settings/update-settings",
  adminAuth, CheckAdminPermission("SETTINGS", "edit"),
  SettingsController.updateSettings,
);
router.post(
  "/settings/upload-logo",
  adminAuth, CheckAdminPermission("SETTINGS", "edit"),
  uploads.single("logo"),
  SettingsController.uploadLogo,
);
router.post(
  "/settings/test-connection",
  adminAuth, CheckAdminPermission("SETTINGS", "edit"),
  SettingsController.testConnection,
);












// ================= AUDIT LOG ROUTES =================

// Get all audit logs with filters and pagination
router.get(
  "/audit-logs",
  adminAuth, CheckAdminPermission("AUDIT_LOG", "view"),
  AuditLogController.getAuditLogs
);

// Get individual audit log details
router.get(
  "/audit-logs/:id",
  adminAuth, CheckAdminPermission("AUDIT_LOG", "view"),
  AuditLogController.getAuditLogById
);




module.exports = router;
