import { Router } from "express";
import multer from "multer";

import {
  addEmployee,
  getAllEmployees,
  getEmployee,
  editEmployee,
  deactivateEmployeeController,
  activateEmployeeController,
  deleteEmployeeController,
  uploadIdDocumentController,
  uploadProfilePictureController,
} from "../controllers/employeeController";

import {
  authenticate,
  authorize,
  scopeSites,
} from "../middleware/authMiddleware";
import { scopeByIdParam, lookupSite } from "../middleware/siteScope";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

// If authenticate is already applied where this router is mounted,
// you can drop it here, but scopeSites must run before any handler.
router.use(authenticate, scopeSites);

// Every :id route is site-checked, so a scoped user can't touch
// another site's employee by guessing ids.
router.param(
  "id",
  scopeByIdParam(lookupSite("SELECT site_id FROM employees WHERE id = $1")),
);

// ---------------- Read ----------------
// List: staff see all; clients and first aiders only their own site(s)
// (and a slim shape, see the controller).
router.get(
  "/",
  authorize("rss_staff", "client", "first_aider"),
  getAllEmployees,
);

// Full employee record: staff only. Add "client" here if your client
// portal has an employee detail page.
router.get("/:id", authorize("rss_staff", "client"), getEmployee);

// ---------------- Write: staff only ----------------
router.post("/", authorize("rss_staff", "client"), addEmployee);

router.patch("/:id", authorize("rss_staff", "client"), editEmployee);

router.post(
  "/:id/id-document",
  authorize("rss_staff", "client"),
  upload.single("idDocument"),
  uploadIdDocumentController,
);
router.post(
  "/:id/profile-picture",
  authorize("rss_staff", "client"),
  upload.single("profilePicture"),
  uploadProfilePictureController,
);

// Soft delete
router.patch(
  "/:id/deactivate",
  authorize("rss_staff", "client"),
  deactivateEmployeeController,
);

// Restore a deactivated employee
router.patch(
  "/:id/activate",
  authorize("rss_staff", "client"),
  activateEmployeeController,
);

// Hard delete
router.delete("/:id", authorize("rss_staff", "client"), deleteEmployeeController);

export default router;
