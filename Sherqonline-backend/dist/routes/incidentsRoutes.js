"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const incidentsController_1 = require("../controllers/incidentsController");
const authMiddleware_1 = require("../middleware/authMiddleware");
const siteScope_1 = require("../middleware/siteScope");
// In-memory storage: files are streamed straight to Azure Blob in
// the controller, same as the medicals upload path.
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage() });
const router = (0, express_1.Router)();
// All roles that can touch this module. Per-route authorize() calls
// below narrow it further. scopeSites limits clients/first aiders to
// their own sites.
router.use(authMiddleware_1.authenticate, (0, authMiddleware_1.authorize)("rss_staff", "client", "first_aider"), authMiddleware_1.scopeSites);
// Every route with :id is site-checked here, so a client can never
// read or change another site's record.
router.param("id", (0, siteScope_1.scopeByIdParam)((0, siteScope_1.lookupSite)("SELECT site_id FROM incident_records WHERE id = $1")));
// Reads (staff, clients, first aiders)
// "/archived" (recycle bin, RSS only) MUST come before "/:id".
router.get("/archived", (0, authMiddleware_1.authorize)("rss_staff"), incidentsController_1.listArchivedIncidentRecords);
router.get("/", incidentsController_1.getAllIncidentRecords);
router.get("/:id", incidentsController_1.getIncidentRecord);
router.get("/:id/evidence/:fileId/url", incidentsController_1.getEvidenceFileUrl);
// Create / delete / workflow (staff + clients)
router.post("/", (0, authMiddleware_1.authorize)("rss_staff", "client"), incidentsController_1.addIncidentRecord);
// Delete = move to the recycle bin; only RSS staff can restore
router.post("/:id/restore", (0, authMiddleware_1.authorize)("rss_staff"), incidentsController_1.restoreIncidentRecordController);
router.delete("/:id", (0, authMiddleware_1.authorize)("rss_staff", "client"), incidentsController_1.deleteIncidentRecordController);
router.patch("/:id/status", (0, authMiddleware_1.authorize)("rss_staff", "client"), incidentsController_1.updateIncidentStatusController);
router.patch("/:id/investigation", (0, authMiddleware_1.authorize)("rss_staff", "client"), incidentsController_1.updateInvestigationController);
// Edit: staff, clients, plus first aiders (to sign first-aid entries)
router.put("/:id", (0, authMiddleware_1.authorize)("rss_staff", "client", "first_aider"), incidentsController_1.editIncidentRecord);
// Evidence files (staff + clients)
router.post("/:id/evidence", (0, authMiddleware_1.authorize)("rss_staff", "client"), upload.array("files"), incidentsController_1.uploadEvidenceController);
router.delete("/:id/evidence/:fileId", (0, authMiddleware_1.authorize)("rss_staff", "client"), incidentsController_1.deleteEvidenceFileController);
exports.default = router;
