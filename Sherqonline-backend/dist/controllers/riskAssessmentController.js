"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.uploadPdfController = exports.uploadLogoController = exports.restoreRiskAssessmentController = exports.listArchivedRiskAssessments = exports.deleteRiskAssessmentController = exports.editRiskAssessment = exports.getRiskAssessment = exports.getAllRiskAssessments = exports.addRiskAssessment = void 0;
const riskAssessment_1 = require("../models/riskAssessment");
const siteResolver_1 = require("../models/siteResolver");
const siteScope_1 = require("../middleware/siteScope");
const riskAssessmentBlob_1 = require("../config/riskAssessmentBlob");
function withFileUrls(row) {
    return {
        ...row,
        company_logo_url: row.company_logo_blob_name
            ? (0, riskAssessmentBlob_1.getRiskAssessmentFileSasUrl)(row.company_logo_blob_name)
            : null,
        pdf_url: row.pdf_blob_name
            ? (0, riskAssessmentBlob_1.getRiskAssessmentFileSasUrl)(row.pdf_blob_name)
            : null,
    };
}
// The logged-in user's id (set by authenticate). Used only to record
// deleted_by; it is NOT a permission check.
const currentUserId = (req) => req.user?.id ?? null;
const addRiskAssessment = async (req, res) => {
    try {
        // Every assessment must belong to a site, otherwise no client would
        // ever see it.
        const site = await (0, siteResolver_1.resolveSite)({ siteId: req.body.siteId });
        if (!site.id) {
            return res.status(400).json({ message: "siteId is required" });
        }
        const saved = await (0, riskAssessment_1.createRiskAssessment)({
            ...req.body,
            siteId: site.id,
            linkedSite: site.name,
        });
        res.status(201).json(withFileUrls(saved));
    }
    catch (error) {
        console.error("Failed to create risk assessment:", error);
        res
            .status(error.status ?? 500)
            .json({ message: error.message || "Failed to create risk assessment" });
    }
};
exports.addRiskAssessment = addRiskAssessment;
const getAllRiskAssessments = async (req, res) => {
    try {
        const rows = await (0, riskAssessment_1.getRiskAssessments)((0, siteScope_1.siteIdsFor)(req));
        res.json(rows.map(withFileUrls));
    }
    catch (error) {
        console.error("Failed to fetch risk assessments:", error);
        res.status(500).json({ message: error.message || "Failed to fetch risk assessments" });
    }
};
exports.getAllRiskAssessments = getAllRiskAssessments;
// By-id access is site-checked by router.param("id", ...) in the router.
const getRiskAssessment = async (req, res) => {
    try {
        const row = await (0, riskAssessment_1.getRiskAssessmentById)(Number(req.params.id));
        if (!row)
            return res.status(404).json({ message: "Risk assessment not found" });
        res.json(withFileUrls(row));
    }
    catch (error) {
        console.error("Failed to fetch risk assessment:", error);
        res.status(500).json({ message: error.message || "Failed to fetch risk assessment" });
    }
};
exports.getRiskAssessment = getRiskAssessment;
const editRiskAssessment = async (req, res) => {
    try {
        // Files are only ever set by the upload endpoints, and linkedSite is
        // always derived from siteId, so none of these are accepted as-is.
        const { companyLogoBlobName, companyLogoFileName, companyLogoSize, companyLogoMimeType, pdfBlobName, pdfFileName, pdfSize, pdfMimeType, linkedSite, ...safe } = req.body;
        const updates = { ...safe };
        if (safe.siteId) {
            const site = await (0, siteResolver_1.resolveSite)({ siteId: safe.siteId });
            updates.siteId = site.id;
            updates.linkedSite = site.name;
        }
        else {
            delete updates.siteId;
        }
        const updated = await (0, riskAssessment_1.updateRiskAssessment)(Number(req.params.id), updates);
        if (!updated)
            return res.status(404).json({ message: "Risk assessment not found" });
        res.json(withFileUrls(updated));
    }
    catch (error) {
        console.error("Failed to update risk assessment:", error);
        res
            .status(error.status ?? 500)
            .json({ message: error.message || "Failed to update risk assessment" });
    }
};
exports.editRiskAssessment = editRiskAssessment;
// Moves the assessment to the recycle bin. The logo and PDF blobs are KEPT
// so a restore brings the assessment back complete.
const deleteRiskAssessmentController = async (req, res) => {
    try {
        const deleted = await (0, riskAssessment_1.softDeleteRiskAssessment)(Number(req.params.id), currentUserId(req));
        if (!deleted)
            return res.status(404).json({ message: "Risk assessment not found" });
        res.json({ id: deleted.id });
    }
    catch (error) {
        console.error("Failed to delete risk assessment:", error);
        res.status(500).json({ message: error.message || "Failed to delete risk assessment" });
    }
};
exports.deleteRiskAssessmentController = deleteRiskAssessmentController;
/** GET /risk-assessments/archived  (RSS staff only) */
const listArchivedRiskAssessments = async (_req, res) => {
    try {
        res.json(await (0, riskAssessment_1.getArchivedRiskAssessments)());
    }
    catch (error) {
        res.status(500).json({ message: error.message });
    }
};
exports.listArchivedRiskAssessments = listArchivedRiskAssessments;
/** POST /risk-assessments/:id/restore  (RSS staff only) */
const restoreRiskAssessmentController = async (req, res) => {
    try {
        const restored = await (0, riskAssessment_1.restoreRiskAssessment)(Number(req.params.id));
        if (!restored) {
            return res
                .status(404)
                .json({ message: "Deleted risk assessment not found" });
        }
        res.json({ id: restored.id });
    }
    catch (error) {
        res.status(500).json({ message: error.message });
    }
};
exports.restoreRiskAssessmentController = restoreRiskAssessmentController;
const uploadLogoController = async (req, res) => {
    try {
        const file = req.file;
        if (!file)
            return res.status(400).json({ message: "No file provided" });
        const raId = Number(req.params.id);
        const existing = await (0, riskAssessment_1.getRiskAssessmentById)(raId);
        if (!existing)
            return res.status(404).json({ message: "Risk assessment not found" });
        if (existing.company_logo_blob_name) {
            await (0, riskAssessmentBlob_1.deleteRiskAssessmentFile)(existing.company_logo_blob_name).catch((err) => console.error("Failed to delete previous logo:", err));
        }
        const uploaded = await (0, riskAssessmentBlob_1.uploadRiskAssessmentLogo)(file.buffer, file.originalname, file.mimetype, raId);
        const updated = await (0, riskAssessment_1.updateRiskAssessment)(raId, {
            companyLogoBlobName: uploaded.blobName,
            companyLogoFileName: uploaded.fileName,
            companyLogoSize: uploaded.fileSize,
            companyLogoMimeType: uploaded.mimeType,
        });
        res.json(withFileUrls(updated));
    }
    catch (error) {
        console.error("Failed to upload logo:", error);
        res.status(500).json({ message: error.message || "Failed to upload logo" });
    }
};
exports.uploadLogoController = uploadLogoController;
const uploadPdfController = async (req, res) => {
    try {
        const file = req.file;
        if (!file)
            return res.status(400).json({ message: "No file provided" });
        const raId = Number(req.params.id);
        const existing = await (0, riskAssessment_1.getRiskAssessmentById)(raId);
        if (!existing)
            return res.status(404).json({ message: "Risk assessment not found" });
        if (existing.pdf_blob_name) {
            await (0, riskAssessmentBlob_1.deleteRiskAssessmentFile)(existing.pdf_blob_name).catch((err) => console.error("Failed to delete previous PDF:", err));
        }
        const uploaded = await (0, riskAssessmentBlob_1.uploadRiskAssessmentPdf)(file.buffer, file.originalname, file.mimetype, raId);
        const updated = await (0, riskAssessment_1.updateRiskAssessment)(raId, {
            pdfBlobName: uploaded.blobName,
            pdfFileName: uploaded.fileName,
            pdfSize: uploaded.fileSize,
            pdfMimeType: uploaded.mimeType,
        });
        res.json(withFileUrls(updated));
    }
    catch (error) {
        console.error("Failed to upload PDF:", error);
        res.status(500).json({ message: error.message || "Failed to upload PDF" });
    }
};
exports.uploadPdfController = uploadPdfController;
