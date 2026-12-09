"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteEvidenceFileController = exports.getEvidenceFileUrl = exports.uploadEvidenceController = exports.updateInvestigationController = exports.restoreIncidentRecordController = exports.listArchivedIncidentRecords = exports.deleteIncidentRecordController = exports.updateIncidentStatusController = exports.editIncidentRecord = exports.getIncidentRecord = exports.getAllIncidentRecords = exports.addIncidentRecord = void 0;
const incidentRecords_1 = require("../models/incidentRecords");
const investigations_1 = require("../models/investigations");
const incidentEvidence_1 = require("../models/incidentEvidence");
const firstAidEntries_1 = require("../models/firstAidEntries");
const employee_1 = require("../models/employee");
const siteResolver_1 = require("../models/siteResolver");
const siteScope_1 = require("../middleware/siteScope");
const azureBlobIncidents_1 = require("../services/azureBlobIncidents");
/* ------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------ */
function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}
const isClient = (req) => req.user?.role === "client";
const isFirstAider = (req) => req.user?.role === "first_aider";
function parseIncidentBody(body) {
    return {
        type: body.type,
        employeeId: body.employeeId ? Number(body.employeeId) : null,
        division: body.division || null,
        site: body.site || null,
        // siteId is resolved separately (see resolveSiteForRequest)
        siteId: undefined,
        // undefined (not null) when the request doesn't send it, so a
        // partial edit (e.g. a first-aider signing) never wipes it out.
        supervisor: body.supervisor !== undefined ? body.supervisor || null : undefined,
        incidentDate: body.incidentDate || null,
        incidentTime: body.incidentTime || null,
        category: body.category || null,
        title: body.title || "",
        description: body.description || "",
        status: body.status || undefined,
        injuryType: body.injuryType || null,
        ncrType: body.ncrType || null,
        identifiedBy: body.identifiedBy || null,
        department: body.department || null,
        bodyPart: body.bodyPart || null,
        effect: body.effect || null,
        disablement: body.disablement || null,
    };
}
/**
 * Works out which site an incident belongs to: an explicit siteId,
 * else the site NAME the form sends, else the employee's site.
 * Returns { id: null } only if none of those exist.
 */
async function resolveIncidentSite(body, employeeId) {
    if (body.siteId || body.site) {
        return (0, siteResolver_1.resolveSite)({ siteId: body.siteId, siteLocation: body.site });
    }
    if (employeeId) {
        const employee = await (0, employee_1.getEmployeeById)(employeeId);
        if (employee?.site_id) {
            return (0, siteResolver_1.resolveSite)({ siteId: employee.site_id });
        }
    }
    return { id: null, name: null };
}
/**
 * Client -> always their own site, whatever the body says.
 * Others -> explicit site / employee's site, but it must be one they may access.
 * Staff  -> (siteIdsFor === undefined) unrestricted.
 */
async function resolveSiteForRequest(req, employeeId) {
    const allowed = (0, siteScope_1.siteIdsFor)(req);
    if (isClient(req)) {
        if (!allowed?.length) {
            throw httpError(403, "Your account is not linked to a site");
        }
        return (0, siteResolver_1.resolveSite)({ siteId: allowed[0] });
    }
    const site = await resolveIncidentSite(req.body, employeeId);
    if (allowed && site.id && !allowed.includes(site.id)) {
        throw httpError(403, "You don't have access to that site");
    }
    return site;
}
// Stops a scoped user attaching an employee from another site
// (the register JOINs employees, so that would leak their name).
async function assertEmployeeInScope(req, employeeId) {
    const allowed = (0, siteScope_1.siteIdsFor)(req);
    if (!allowed || !employeeId)
        return;
    const emp = await (0, employee_1.getEmployeeById)(employeeId);
    if (!emp?.site_id || !allowed.includes(emp.site_id)) {
        throw httpError(403, "That employee does not belong to your site");
    }
}
async function assertEntriesInScope(req, entries) {
    if (!Array.isArray(entries))
        return;
    for (const e of entries) {
        await assertEmployeeInScope(req, e.employeeId ? Number(e.employeeId) : null);
    }
}
// Maps one incoming first-aid entry (camelCase, matching
// FirstAidEntry on the frontend) onto the model's input shape.
function parseFirstAidEntry(entry) {
    return {
        employeeId: entry.employeeId ? Number(entry.employeeId) : null,
        employeeName: entry.employeeName || null,
        employeeNumber: entry.employeeNumber || null,
        date: entry.date || null,
        time: entry.time || null,
        injury: entry.injury || null,
        treatment: entry.treatment || null,
        comments: entry.comments || null,
        firstAider: entry.firstAider || null,
        firstAiderSignature: entry.firstAiderSignature || null,
        furtherMedicalAttention: !!entry.furtherMedicalAttention,
        status: entry.status || "draft",
    };
}
// Assembles the response shape the frontend expects: the record,
// with `investigation` nested (correctiveActions as an array,
// evidence as [{id, name}], no URLs here, those are fetched
// on demand via getEvidenceFileUrl so a stale SAS token never
// ends up sitting in a list the user loaded 20 minutes ago), and
// `firstAidEntries` attached whenever the record is a First Aid log.
async function buildFullRecord(id) {
    const record = await (0, incidentRecords_1.getIncidentRecordById)(id);
    if (!record)
        return null;
    const investigationRow = await (0, investigations_1.getInvestigationByRecordId)(id);
    const evidenceRows = await (0, incidentEvidence_1.getEvidenceForRecord)(id);
    const evidence = evidenceRows.map((f) => ({ id: f.id, name: f.file_name }));
    const investigation = investigationRow || evidence.length
        ? {
            investigator: investigationRow?.investigator ?? undefined,
            investigationDate: investigationRow?.investigation_date ?? undefined,
            location: investigationRow?.location ?? undefined,
            department: investigationRow?.department ?? undefined,
            immediateCause: investigationRow?.immediate_cause ?? undefined,
            rootCause: investigationRow?.root_cause ?? undefined,
            contributingFactors: investigationRow?.contributing_factors ?? undefined,
            // 5 Whys + damage to property/equipment
            fiveWhys: investigationRow?.five_whys ?? undefined,
            propertyDamage: investigationRow?.property_damage ?? undefined,
            // Action tables (rows of action / responsible person / target date)
            correctiveActionItems: investigationRow?.corrective_action_items ?? undefined,
            preventiveActionItems: investigationRow?.preventive_action_items ?? undefined,
            // Legacy single-text fields, kept so older records still display
            correctiveActions: investigationRow?.corrective_actions ?? [],
            responsiblePerson: investigationRow?.responsible_person ?? undefined,
            dueDate: investigationRow?.due_date ?? undefined,
            preventiveActions: investigationRow?.preventive_actions ?? undefined,
            evidence,
        }
        : undefined;
    let firstAidEntries;
    if (record.type === "injury" &&
        String(record.injury_type).toLowerCase().replace(/[_-]/g, "") === "firstaid") {
        const rows = await (0, firstAidEntries_1.getFirstAidEntriesForRecord)(id);
        firstAidEntries = rows.map((r) => ({
            id: String(r.id),
            employeeId: r.employee_id ? String(r.employee_id) : undefined,
            employeeName: r.employee_name ?? "",
            employeeNumber: r.employee_number ?? "",
            date: r.entry_date ?? "",
            time: r.entry_time ?? "",
            injury: r.injury ?? "",
            treatment: r.treatment ?? "",
            comments: r.comments ?? "",
            firstAider: r.first_aider ?? "",
            firstAiderSignature: r.first_aider_signature ?? undefined,
            furtherMedicalAttention: r.further_medical_attention,
            status: r.status,
        }));
    }
    return { ...record, investigation, firstAidEntries };
}
/* ------------------------------------------------------------------
 * Create
 * ------------------------------------------------------------------ */
const addIncidentRecord = async (req, res) => {
    try {
        const data = parseIncidentBody(req.body);
        if (!data.type || !["incident", "ncr", "injury"].includes(data.type)) {
            res
                .status(400)
                .json({ error: "type must be one of incident, ncr, injury" });
            return;
        }
        if (data.type === "injury" &&
            data.injuryType &&
            !["firstAid", "hospital"].includes(data.injuryType)) {
            res
                .status(400)
                .json({ error: "injuryType must be firstAid or hospital" });
            return;
        }
        await assertEmployeeInScope(req, data.employeeId ?? null);
        await assertEntriesInScope(req, req.body.entries);
        // Every record must belong to a site, otherwise no client would
        // ever see it. Clients are forced onto their own site.
        const site = await resolveSiteForRequest(req, data.employeeId ?? null);
        if (!site.id) {
            res.status(400).json({
                error: "A site is required. Select a site (or an employee who has one).",
            });
            return;
        }
        data.siteId = site.id;
        data.site = site.name;
        const record = await (0, incidentRecords_1.createIncidentRecord)(data);
        // First Aid logs carry their treatment rows in the same submit,
        // so create them right after the header row exists.
        if (data.injuryType === "firstAid" && Array.isArray(req.body.entries)) {
            await (0, firstAidEntries_1.createFirstAidEntries)(record.id, req.body.entries.map(parseFirstAidEntry));
        }
        res.status(201).json(await buildFullRecord(record.id));
    }
    catch (err) {
        console.error(err);
        res.status(err.status ?? 500).json({
            error: err.message,
            detail: err.detail,
            code: err.code,
        });
    }
};
exports.addIncidentRecord = addIncidentRecord;
/* ------------------------------------------------------------------
 * Read
 * ------------------------------------------------------------------ */
const getAllIncidentRecords = async (req, res) => {
    try {
        const rows = await (0, incidentRecords_1.getIncidentRecords)({
            type: req.query.type,
            status: req.query.status,
            siteLocation: req.query.site,
            // undefined for staff (all sites); the client's own site(s) otherwise
            siteIds: (0, siteScope_1.siteIdsFor)(req),
        });
        // Registry table view doesn't need investigation/evidence/entry
        // detail, so we skip buildFullRecord here for speed. The detail
        // view fetches it per-record via GET /:id.
        res.json(rows);
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};
exports.getAllIncidentRecords = getAllIncidentRecords;
// By-id access is site-checked by router.param("id", ...) in the router.
const getIncidentRecord = async (req, res) => {
    try {
        const record = await buildFullRecord(Number(req.params.id));
        if (!record) {
            res.status(404).json({ message: "Record not found" });
            return;
        }
        res.json(record);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.getIncidentRecord = getIncidentRecord;
/* ------------------------------------------------------------------
 * Edit
 * ------------------------------------------------------------------ */
const editIncidentRecord = async (req, res) => {
    try {
        const id = Number(req.params.id);
        const current = await (0, incidentRecords_1.getIncidentRecordById)(id);
        if (!current) {
            res.status(404).json({ message: "Record not found" });
            return;
        }
        const data = parseIncidentBody(req.body);
        // First aiders sign entries; they don't control workflow status.
        if (isFirstAider(req))
            data.status = undefined;
        await assertEmployeeInScope(req, data.employeeId ?? null);
        await assertEntriesInScope(req, req.body.entries);
        if (isClient(req)) {
            // Clients can never move a record to another site. Also clear
            // `site`, otherwise parseIncidentBody's `|| null` would blank the
            // stored name.
            data.siteId = undefined;
            data.site = undefined;
        }
        else {
            // Only touch the site if the request actually changes it. Forms
            // re-send the old site name on every save; resolving it again would
            // fail for old records whose name no longer matches a site.
            const sendsNewSite = !!req.body.siteId ||
                (!!req.body.site && req.body.site !== current.site);
            if (sendsNewSite) {
                const site = await (0, siteResolver_1.resolveSite)({
                    siteId: req.body.siteId,
                    siteLocation: req.body.site,
                });
                const allowed = (0, siteScope_1.siteIdsFor)(req);
                if (allowed && site.id && !allowed.includes(site.id)) {
                    throw httpError(403, "You don't have access to that site");
                }
                data.siteId = site.id;
                data.site = site.name;
            }
            else {
                data.siteId = undefined;
                data.site = undefined;
            }
        }
        const updated = await (0, incidentRecords_1.updateIncidentRecord)(id, data);
        if (!updated) {
            res.status(404).json({ message: "Record not found" });
            return;
        }
        if (updated.injury_type === "firstAid" && Array.isArray(req.body.entries)) {
            await (0, firstAidEntries_1.replaceFirstAidEntries)(updated.id, req.body.entries.map(parseFirstAidEntry));
        }
        res.json(await buildFullRecord(updated.id));
    }
    catch (err) {
        res.status(err.status ?? 500).json({ error: err.message });
    }
};
exports.editIncidentRecord = editIncidentRecord;
/* ------------------------------------------------------------------
 * Status / delete
 * ------------------------------------------------------------------ */
const updateIncidentStatusController = async (req, res) => {
    try {
        const { status } = req.body;
        if (!["Created", "Under Investigation", "Complete"].includes(status)) {
            res.status(400).json({ error: "Invalid status" });
            return;
        }
        const updated = await (0, incidentRecords_1.updateIncidentStatus)(Number(req.params.id), status);
        if (!updated) {
            res.status(404).json({ message: "Record not found" });
            return;
        }
        res.json(await buildFullRecord(updated.id));
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.updateIncidentStatusController = updateIncidentStatusController;
const currentUserId = (req) => req.user?.id ?? null;
const deleteIncidentRecordController = async (req, res) => {
    try {
        const deleted = await (0, incidentRecords_1.softDeleteIncidentRecord)(Number(req.params.id), currentUserId(req));
        if (!deleted) {
            res.status(404).json({ message: "Record not found" });
            return;
        }
        res.json({ message: "Record moved to the recycle bin", id: deleted.id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.deleteIncidentRecordController = deleteIncidentRecordController;
const listArchivedIncidentRecords = async (_req, res) => {
    try {
        res.json(await (0, incidentRecords_1.getArchivedIncidentRecords)());
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.listArchivedIncidentRecords = listArchivedIncidentRecords;
const restoreIncidentRecordController = async (req, res) => {
    try {
        const restored = await (0, incidentRecords_1.restoreIncidentRecord)(Number(req.params.id));
        if (!restored) {
            res.status(404).json({ message: "Deleted record not found" });
            return;
        }
        res.json({ message: "Record restored", id: restored.id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.restoreIncidentRecordController = restoreIncidentRecordController;
/* ------------------------------------------------------------------
 * Investigation
 * ------------------------------------------------------------------ */
// Partial update: only the investigation fields present in the
// body get written. Frontend debounces calls per field while typing.
const updateInvestigationController = async (req, res) => {
    try {
        const recordId = Number(req.params.id);
        const body = req.body;
        await (0, investigations_1.upsertInvestigation)(recordId, body);
        res.json(await buildFullRecord(recordId));
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};
exports.updateInvestigationController = updateInvestigationController;
/* ------------------------------------------------------------------
 * Evidence
 * ------------------------------------------------------------------ */
// Accepts multiple files (multer .array("files")).
const uploadEvidenceController = async (req, res) => {
    try {
        const recordId = Number(req.params.id);
        const files = req.files || [];
        if (files.length === 0) {
            res.status(400).json({ error: "No files provided" });
            return;
        }
        const uploadedBlobNames = [];
        try {
            for (const file of files) {
                const meta = await (0, azureBlobIncidents_1.uploadIncidentEvidence)(file.buffer, file.originalname, file.mimetype, recordId);
                uploadedBlobNames.push(meta.blobName);
                await (0, incidentEvidence_1.addEvidenceFile)(recordId, meta);
            }
            res.status(201).json(await buildFullRecord(recordId));
        }
        catch (err) {
            for (const blobName of uploadedBlobNames) {
                try {
                    await (0, azureBlobIncidents_1.deleteIncidentEvidence)(blobName);
                }
                catch (cleanupError) {
                    console.error("Failed to clean up Azure blob:", cleanupError);
                }
            }
            throw err;
        }
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};
exports.uploadEvidenceController = uploadEvidenceController;
// Short-lived signed URL for one evidence file, generated on demand
// (never a public link).
const getEvidenceFileUrl = async (req, res) => {
    try {
        const recordId = Number(req.params.id);
        const fileId = Number(req.params.fileId);
        const files = await (0, incidentEvidence_1.getEvidenceForRecord)(recordId);
        const file = files.find((f) => f.id === fileId);
        if (!file) {
            res.status(404).json({ message: "Evidence file not found" });
            return;
        }
        const url = (0, azureBlobIncidents_1.getIncidentEvidenceSasUrl)(file.file_blob_name);
        res.json({ url, fileName: file.file_name, expiresInMinutes: 10 });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.getEvidenceFileUrl = getEvidenceFileUrl;
const deleteEvidenceFileController = async (req, res) => {
    try {
        const recordId = Number(req.params.id);
        const fileId = Number(req.params.fileId);
        // The record in the URL is site-checked by router.param. Make sure the
        // file really belongs to THAT record, otherwise a client could delete
        // another site's file by pairing their own record id with its file id.
        const files = await (0, incidentEvidence_1.getEvidenceForRecord)(recordId);
        if (!files.some((f) => f.id === fileId)) {
            res.status(404).json({ message: "Evidence file not found" });
            return;
        }
        const deleted = await (0, incidentEvidence_1.deleteEvidenceFile)(fileId);
        if (!deleted) {
            res.status(404).json({ message: "Evidence file not found" });
            return;
        }
        await (0, azureBlobIncidents_1.deleteIncidentEvidence)(deleted.file_blob_name);
        res.json({ message: "Evidence file deleted", id: deleted.id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.deleteEvidenceFileController = deleteEvidenceFileController;
