import { Router } from "express";
import multer from "multer";

import {
  addIncidentRecord,
  getAllIncidentRecords,
  getIncidentRecord,
  editIncidentRecord,
  updateIncidentStatusController,
  deleteIncidentRecordController,
  listArchivedIncidentRecords,
  restoreIncidentRecordController,
  updateInvestigationController,
  uploadEvidenceController,
  getEvidenceFileUrl,
  deleteEvidenceFileController,
} from "../controllers/incidentsController";

import {
  authenticate,
  authorize,
  scopeSites,
} from "../middleware/authMiddleware";
import { scopeByIdParam, lookupSite } from "../middleware/siteScope";

// In-memory storage: files are streamed straight to Azure Blob in
// the controller, same as the medicals upload path.
const upload = multer({ storage: multer.memoryStorage() });

const router = Router();

// All roles that can touch this module. Per-route authorize() calls
// below narrow it further. scopeSites limits clients/first aiders to
// their own sites.
router.use(
  authenticate,
  authorize("rss_staff", "client", "first_aider"),
  scopeSites,
);

// Every route with :id is site-checked here, so a client can never
// read or change another site's record.
router.param(
  "id",
  scopeByIdParam(
    lookupSite("SELECT site_id FROM incident_records WHERE id = $1"),
  ),
);

// Reads (staff, clients, first aiders)
// "/archived" (recycle bin, RSS only) MUST come before "/:id".
router.get("/archived", authorize("rss_staff"), listArchivedIncidentRecords);
router.get("/", getAllIncidentRecords);
router.get("/:id", getIncidentRecord);
router.get("/:id/evidence/:fileId/url", getEvidenceFileUrl);

// Create / delete / workflow (staff + clients)
router.post("/", authorize("rss_staff", "client"), addIncidentRecord);

// Delete = move to the recycle bin; only RSS staff can restore
router.post(
  "/:id/restore",
  authorize("rss_staff"),
  restoreIncidentRecordController,
);
router.delete(
  "/:id",
  authorize("rss_staff", "client"),
  deleteIncidentRecordController,
);
router.patch(
  "/:id/status",
  authorize("rss_staff", "client"),
  updateIncidentStatusController,
);
router.patch(
  "/:id/investigation",
  authorize("rss_staff", "client"),
  updateInvestigationController,
);

// Edit: staff, clients, plus first aiders (to sign first-aid entries)
router.put(
  "/:id",
  authorize("rss_staff", "client", "first_aider"),
  editIncidentRecord,
);

// Evidence files (staff + clients)
router.post(
  "/:id/evidence",
  authorize("rss_staff", "client"),
  upload.array("files"),
  uploadEvidenceController,
);
router.delete(
  "/:id/evidence/:fileId",
  authorize("rss_staff", "client"),
  deleteEvidenceFileController,
);

export default router;