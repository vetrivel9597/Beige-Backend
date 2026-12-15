const router = require("express").Router();
const auth = require("../Middleware/AuthAdmin");
const requireAdminRole = require("../Middleware/adminRole");
const permission = require("../Middleware/CheckAdminPermission");
const safety = require("../Controllers/AdminController/AISafetyController");
const lookCategories = require("../Controllers/AdminController/AILookCategoriesController");
const lookRecipes = require("../Controllers/LookRecipesController");
const lookReference = require("../Controllers/AdminController/AILookReferenceController");
const lookShades = require("../Controllers/AdminController/AILookShadesController");
const concerns = require("../Controllers/AdminController/AIConcernController");
const skinTypes = require("../Controllers/AdminController/AISkinTypesController");
const routines = require("../Controllers/AdminController/AIRoutineController");
const capture = require("../Controllers/AdminController/AICaptureSettingsController");
const usage = require("../Controllers/AdminController/AIUsageController");
const questions = require("../Controllers/AdminController/AIQuestionBankController");
const derm = require("../Controllers/AdminController/AIDermAuditController");
const studio = require("../Controllers/AdminController/AIStudioController");

function safetyEditor(action) {
  return (req, res, next) => {
    if (req.admin.role !== "SUPER_ADMIN" && req.admin.roleName !== "AI_MANAGER") {
      return res.status(403).json({ status: false, message: "Safety rule changes require a Super Admin or AI Manager." });
    }
    return permission("AI_SAFETY", action)(req, res, next);
  };
}

function questionPermission(action) {
  return (req, res, next) => {
    const module = req.query.module;
    if (!["skin", "look"].includes(module)) return res.status(400).json({ status: false, message: "Choose skin or look." });
    return permission(module === "skin" ? "SKIN_AI" : "LOOK_AI", action)(req, res, next);
  };
}

router.get("/audits", auth, permission("AI_DERM_AUDIT", "view"), derm.list);
router.post("/audits", auth, permission("AI_DERM_AUDIT", "create"), derm.create);
router.get("/audits/trend", auth, permission("AI_DERM_AUDIT", "export"), derm.trend);
router.get("/audits/:id", auth, permission("AI_DERM_AUDIT", "view"), derm.detail);
router.get("/audits/:id/report", auth, permission("AI_DERM_AUDIT", "export"), derm.report);
router.get("/audits/:id/cases/:caseId/image", auth, permission("AI_DERM_AUDIT", "edit"), derm.image);
router.post("/audits/:id/cases/:caseId/label", auth, permission("AI_DERM_AUDIT", "edit"), derm.label);

router.get("/questions", auth, questionPermission("view"), questions.list);
router.patch("/questions", auth, questionPermission("edit"), questions.save);
router.get("/settings/limits", auth, requireAdminRole(), usage.getSettings);
router.patch("/settings/limits", auth, requireAdminRole(), usage.updateSettings);
router.get("/settings/retention", auth, requireAdminRole(), usage.getRetention);
router.patch("/settings/retention", auth, requireAdminRole(), usage.updateRetention);
router.post("/settings/models/test", auth, requireAdminRole(), usage.testModel);
router.get("/metrics", auth, permission("AI_SCAN_LOGS", "view"), usage.metrics);
router.get("/settings/kill-switch", auth, permission("AI_SCAN_LOGS", "view"), studio.getAvailability);
router.patch("/settings/kill-switch", auth, requireAdminRole(), studio.updateAvailability);
router.get("/scans", auth, permission("AI_SCAN_LOGS", "view"), studio.listScans);
router.get("/scans/export", auth, permission("AI_SCAN_LOGS", "view"), permission("AI_SCAN_LOGS", "export"), studio.exportScans);
router.patch("/scans/:id/flag", auth, permission("AI_SCAN_LOGS", "edit"), studio.updateFlag);
router.get("/scans/:id/image", auth, permission("AI_SCAN_LOGS", "edit"), studio.getScanImage);
router.get("/scans/:id", auth, permission("AI_SCAN_LOGS", "view"), studio.getScan);
router.get("/feedback", auth, permission("AI_SCAN_LOGS", "view"), studio.listFeedback);
router.patch("/feedback/:id", auth, permission("AI_SCAN_LOGS", "edit"), studio.reviewFeedback);

router.get("/concerns", auth, permission("SKIN_AI", "view"), concerns.list);
router.post("/concerns", auth, permission("SKIN_AI", "create"), concerns.create);
router.patch("/concerns/reorder", auth, permission("SKIN_AI", "edit"), concerns.reorder);
router.patch("/concerns/:key", auth, permission("SKIN_AI", "edit"), concerns.update);
router.delete("/concerns/:key", auth, permission("SKIN_AI", "delete"), concerns.remove);
router.get("/skin-types", auth, permission("SKIN_AI", "view"), skinTypes.list);
router.patch("/skin-types", auth, permission("SKIN_AI", "edit"), skinTypes.update);
router.get("/routine-templates", auth, permission("SKIN_AI", "view"), routines.list);
router.patch("/routine-templates", auth, permission("SKIN_AI", "edit"), routines.update);
router.post("/routine-templates/preview", auth, permission("SKIN_AI", "view"), routines.preview);
router.get("/capture-settings", auth, permission("SKIN_AI", "view"), capture.list);
router.patch("/capture-settings", auth, permission("SKIN_AI", "edit"), capture.update);
router.get("/texts", auth, permission("SKIN_AI", "view"), studio.getSkinTexts);
router.patch("/texts", auth, permission("SKIN_AI", "edit"), studio.updateSkinTexts);
router.get("/look-categories", auth, permission("LOOK_AI", "view"), lookCategories.list);
router.patch("/look-categories", auth, permission("LOOK_AI", "edit"), lookCategories.update);
router.get("/looks", auth, permission("LOOK_AI", "view"), lookRecipes.adminList);
router.post("/looks", auth, permission("LOOK_AI", "create"), lookRecipes.save);
router.patch("/looks/:id", auth, permission("LOOK_AI", "edit"), lookRecipes.save);
router.delete("/looks/:id", auth, permission("LOOK_AI", "delete"), lookRecipes.remove);
router.get("/reference-settings", auth, permission("LOOK_AI", "view"), lookReference.list);
router.patch("/reference-settings", auth, permission("LOOK_AI", "edit"), lookReference.update);
router.get("/shade-match-settings", auth, permission("LOOK_AI", "view"), lookShades.getSettings);
router.patch("/shade-match-settings", auth, permission("LOOK_AI", "edit"), lookShades.updateSettings);
router.post("/looks/:id/preview", auth, permission("LOOK_AI", "view"), lookShades.preview);
// Module 13 safety rules. SAF-11: only staff with AI_SAFETY create/edit/delete (Super Admin, AI Manager) change rules.
router.get("/rules", auth, permission("AI_SAFETY", "view"), safety.getRules);
router.post("/rules", auth, safetyEditor("create"), safety.createRule);
router.patch("/rules/reorder", auth, safetyEditor("edit"), safety.reorderRules);
router.post("/rules/test", auth, permission("AI_SAFETY", "view"), safety.testRules);
router.post("/rules/replay/:scanId", auth, permission("AI_SAFETY", "view"), permission("AI_SCAN_LOGS", "view"), safety.replayScan);
router.post("/rules/:id/replay/:scanId", auth, permission("AI_SAFETY", "view"), permission("AI_SCAN_LOGS", "view"), safety.replayScan);
router.patch("/rules/:id", auth, safetyEditor("edit"), safety.updateRule);
router.delete("/rules/:id", auth, safetyEditor("delete"), safety.deleteRule);

module.exports = router;
