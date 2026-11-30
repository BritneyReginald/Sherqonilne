"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getTrainingRecordFileUrl = exports.restoreTrainingRecordController = exports.listArchivedTrainingRecords = exports.deleteTrainingRecordController = exports.editTrainingRecord = exports.getTrainingRecord = exports.getAllTrainingRecords = exports.addTrainingRecord = void 0;
const trainingRecord_1 = require("../models/trainingRecord");
const azureBlobTraining_1 = require("../services/azureBlobTraining");
const siteScope_1 = require("../middleware/siteScope");
function parseTrainingBody(body) {
    return {
        employeeId: Number(body.employeeId),
        trainingType: body.trainingType || null,
        certificateName: body.certificateName,
        provider: body.provider,
        trainingCategory: body.trainingCategory || "Safety",
        isLegallyRequired: body.isLegallyRequired === true || body.isLegallyRequired === "true",
        completionDate: body.completionDate,
        expiryDate: body.expiryDate,
    };
}
const addTrainingRecord = async (req, res) => {
    let fileMeta = null;
    try {
        const data = parseTrainingBody(req.body);
        if (!data.employeeId ||
            !data.certificateName ||
            !data.provider ||
            !data.completionDate ||
            !data.expiryDate) {
            res
                .status(400)
                .json({
                error: "employeeId, certificateName, provider, completionDate, and expiryDate are required",
            });
            return;
        }
        if (req.file) {
            fileMeta = await (0, azureBlobTraining_1.uploadTrainingCertificate)(req.file.buffer, req.file.originalname, req.file.mimetype, data.employeeId);
        }
        res.status(201).json(await (0, trainingRecord_1.createTrainingRecord)(data, fileMeta));
    }
    catch (err) {
        if (fileMeta?.blobName)
            await (0, azureBlobTraining_1.deleteTrainingCertificate)(fileMeta.blobName).catch(() => { });
        console.error(err);
        res
            .status(500)
            .json({ error: err.message, detail: err.detail, code: err.code });
    }
};
exports.addTrainingRecord = addTrainingRecord;
const getAllTrainingRecords = async (req, res) => {
    try {
        const records = await (0, trainingRecord_1.getTrainingRecords)({
            employeeId: req.query.employeeId
                ? Number(req.query.employeeId)
                : undefined,
            siteLocation: req.query.site,
            siteIds: (0, siteScope_1.siteIdsFor)(req),
        });
        res.json(records);
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};
exports.getAllTrainingRecords = getAllTrainingRecords;
// By-id access (including /file) is site-checked by router.param("id").
const getTrainingRecord = async (req, res) => {
    try {
        const record = await (0, trainingRecord_1.getTrainingRecordById)(Number(req.params.id));
        if (!record) {
            res.status(404).json({ message: "Training record not found" });
            return;
        }
        res.json(record);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.getTrainingRecord = getTrainingRecord;
const currentUserId = (req) => req.user?.id ?? null;
const editTrainingRecord = async (req, res) => {
    try {
        const id = Number(req.params.id);
        const existing = await (0, trainingRecord_1.getTrainingRecordById)(id);
        if (!existing) {
            res.status(404).json({ message: "Training record not found" });
            return;
        }
        const b = req.body;
        const u = {};
        if (b.trainingType !== undefined)
            u.trainingType = b.trainingType || null;
        if (b.certificateName !== undefined)
            u.certificateName = b.certificateName;
        if (b.provider !== undefined)
            u.provider = b.provider;
        if (b.trainingCategory !== undefined)
            u.trainingCategory = b.trainingCategory || "Safety";
        if (b.isLegallyRequired !== undefined)
            u.isLegallyRequired = b.isLegallyRequired === true || b.isLegallyRequired === "true";
        if (b.completionDate !== undefined)
            u.completionDate = b.completionDate;
        if (b.expiryDate !== undefined)
            u.expiryDate = b.expiryDate;
        let record = await (0, trainingRecord_1.updateTrainingRecord)(id, u);
        if (req.file) {
            const meta = await (0, azureBlobTraining_1.uploadTrainingCertificate)(req.file.buffer, req.file.originalname, req.file.mimetype, existing.employee_id);
            record = await (0, trainingRecord_1.attachFileToTrainingRecord)(id, meta);
            if (existing.file_blob_name)
                await (0, azureBlobTraining_1.deleteTrainingCertificate)(existing.file_blob_name).catch(() => { });
        }
        res.json(record);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.editTrainingRecord = editTrainingRecord;
// replaces deleteTrainingRecordController; the blob is KEPT so restore works
const deleteTrainingRecordController = async (req, res) => {
    try {
        const deleted = await (0, trainingRecord_1.softDeleteTrainingRecord)(Number(req.params.id), currentUserId(req));
        if (!deleted) {
            res.status(404).json({ message: "Training record not found" });
            return;
        }
        res.json({ message: "Training record moved to the archive", id: deleted.id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.deleteTrainingRecordController = deleteTrainingRecordController;
const listArchivedTrainingRecords = async (_req, res) => {
    try {
        res.json(await (0, trainingRecord_1.getArchivedTrainingRecords)());
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.listArchivedTrainingRecords = listArchivedTrainingRecords;
const restoreTrainingRecordController = async (req, res) => {
    try {
        const restored = await (0, trainingRecord_1.restoreTrainingRecord)(Number(req.params.id));
        if (!restored) {
            res.status(404).json({ message: "Archived training record not found" });
            return;
        }
        res.json({ message: "Training record restored", id: restored.id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.restoreTrainingRecordController = restoreTrainingRecordController;
const getTrainingRecordFileUrl = async (req, res) => {
    try {
        const record = await (0, trainingRecord_1.getTrainingRecordById)(Number(req.params.id));
        if (!record || !record.file_blob_name) {
            res
                .status(404)
                .json({ message: "No certificate attached to this record" });
            return;
        }
        const url = (0, azureBlobTraining_1.getTrainingCertificateSasUrl)(record.file_blob_name);
        res.json({ url, fileName: record.file_name, expiresInMinutes: 10 });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.getTrainingRecordFileUrl = getTrainingRecordFileUrl;
