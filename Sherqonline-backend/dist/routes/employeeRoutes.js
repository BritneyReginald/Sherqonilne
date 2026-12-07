"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const employeeController_1 = require("../controllers/employeeController");
const authMiddleware_1 = require("../middleware/authMiddleware");
const siteScope_1 = require("../middleware/siteScope");
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});
// If authenticate is already applied where this router is mounted,
// you can drop it here, but scopeSites must run before any handler.
router.use(authMiddleware_1.authenticate, authMiddleware_1.scopeSites);
// Every :id route is site-checked, so a scoped user can't touch
// another site's employee by guessing ids.
router.param("id", (0, siteScope_1.scopeByIdParam)((0, siteScope_1.lookupSite)("SELECT site_id FROM employees WHERE id = $1")));
// ---------------- Read ----------------
// List: staff see all; clients and first aiders only their own site(s)
// (and a slim shape, see the controller).
router.get("/", (0, authMiddleware_1.authorize)("rss_staff", "client", "first_aider"), employeeController_1.getAllEmployees);
// Full employee record: staff only. Add "client" here if your client
// portal has an employee detail page.
router.get("/:id", (0, authMiddleware_1.authorize)("rss_staff", "client"), employeeController_1.getEmployee);
// ---------------- Write: staff only ----------------
router.post("/", (0, authMiddleware_1.authorize)("rss_staff", "client"), employeeController_1.addEmployee);
router.patch("/:id", (0, authMiddleware_1.authorize)("rss_staff", "client"), employeeController_1.editEmployee);
router.post("/:id/id-document", (0, authMiddleware_1.authorize)("rss_staff", "client"), upload.single("idDocument"), employeeController_1.uploadIdDocumentController);
router.post("/:id/profile-picture", (0, authMiddleware_1.authorize)("rss_staff", "client"), upload.single("profilePicture"), employeeController_1.uploadProfilePictureController);
// Soft delete
router.patch("/:id/deactivate", (0, authMiddleware_1.authorize)("rss_staff", "client"), employeeController_1.deactivateEmployeeController);
// Restore a deactivated employee
router.patch("/:id/activate", (0, authMiddleware_1.authorize)("rss_staff", "client"), employeeController_1.activateEmployeeController);
// Hard delete
router.delete("/:id", (0, authMiddleware_1.authorize)("rss_staff", "client"), employeeController_1.deleteEmployeeController);
exports.default = router;
