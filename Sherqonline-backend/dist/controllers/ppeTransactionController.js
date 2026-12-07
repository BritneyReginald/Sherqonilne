"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.restorePPETransactionController = exports.listArchivedPPETransactions = exports.deletePPETransactionController = exports.getPPETransaction = exports.getAllPPETransactions = exports.editPPETransactionController = exports.issuePPE = void 0;
const ppeTransaction_1 = require("../models/ppeTransaction");
const siteScope_1 = require("../middleware/siteScope");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const issuePPE = async (req, res) => {
    try {
        const { employeeId, employeeName, jobTitle, siteLocation, items, signatureData, } = req.body;
        if (!employeeId || !employeeName) {
            res
                .status(400)
                .json({ error: "employeeId and employeeName are required" });
            return;
        }
        if (!Array.isArray(items) || items.length === 0) {
            res.status(400).json({ error: "At least one PPE item must be selected" });
            return;
        }
        if (!signatureData) {
            res.status(400).json({ error: "A signature is required to issue PPE" });
            return;
        }
        const parsedItems = items.map((item) => ({
            itemId: Number(item.itemId),
            size: item.size || null,
            condition: item.condition || "new",
        }));
        let catalogueSiteId = null;
        if (!(0, siteScope_1.isStaff)(req)) {
            catalogueSiteId = (0, siteScope_1.siteIdsFor)(req)?.[0] ?? null;
            if (!catalogueSiteId) {
                res.status(403).json({ error: "No site is linked to this account" });
                return;
            }
        }
        const created = await (0, ppeTransaction_1.createPPETransactions)({
            employeeId: Number(employeeId),
            employeeName,
            jobTitle,
            siteLocation,
            items: parsedItems,
            signatureData,
            catalogueSiteId,
        });
        res.status(201).json(created);
    }
    catch (err) {
        // err.status is set for expected failures (missing size, out of stock,
        // unknown item) so the user sees the real message, not a generic 500.
        if (!err.status)
            console.error(err);
        res
            .status(err.status || 500)
            .json({ error: err.message, detail: err.detail, code: err.code });
    }
};
exports.issuePPE = issuePPE;
// PATCH /ppe/transactions/:id   (RSS staff only)
// body: { itemId, condition, size?, issueDate }
// Site access is checked by router.param("id", ...) in the router.
const editPPETransactionController = async (req, res) => {
    try {
        const itemId = Number(req.body.itemId);
        const condition = req.body.condition;
        const issueDate = req.body.issueDate;
        if (!Number.isInteger(itemId) || itemId <= 0) {
            res.status(400).json({ error: "Select a PPE item" });
            return;
        }
        if (condition !== "new" && condition !== "re-issued-good") {
            res.status(400).json({ error: "Invalid condition" });
            return;
        }
        if (typeof issueDate !== "string" ||
            !DATE_RE.test(issueDate) ||
            Number.isNaN(Date.parse(issueDate))) {
            res.status(400).json({ error: "Issue date must be YYYY-MM-DD" });
            return;
        }
        const updated = await (0, ppeTransaction_1.updatePPETransaction)(Number(req.params.id), {
            itemId,
            condition,
            size: req.body.size || null,
            issueDate,
        });
        if (!updated) {
            res.status(404).json({ error: "PPE record not found" });
            return;
        }
        res.json(updated);
    }
    catch (err) {
        if (!err.status)
            console.error(err);
        res.status(err.status || 500).json({ error: err.message });
    }
};
exports.editPPETransactionController = editPPETransactionController;
const getAllPPETransactions = async (req, res) => {
    try {
        const transactions = await (0, ppeTransaction_1.getPPETransactions)({
            employeeId: req.query.employeeId
                ? Number(req.query.employeeId)
                : undefined,
            category: req.query.category,
            siteLocation: req.query.site,
            siteIds: (0, siteScope_1.siteIdsFor)(req),
        });
        res.json(transactions);
    }
    catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};
exports.getAllPPETransactions = getAllPPETransactions;
// By-id access is site-checked by router.param("id", ...) in the router.
const getPPETransaction = async (req, res) => {
    try {
        const transaction = await (0, ppeTransaction_1.getPPETransactionById)(Number(req.params.id));
        if (!transaction) {
            res.status(404).json({ message: "PPE transaction not found" });
            return;
        }
        res.json(transaction);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.getPPETransaction = getPPETransaction;
// Returns the logged-in user's id (set by authenticate). Used only to
// record deleted_by; it is NOT a permission check.
const currentUserId = (req) => req.user?.id ?? null;
const deletePPETransactionController = async (req, res) => {
    try {
        const deleted = await (0, ppeTransaction_1.softDeletePPETransaction)(Number(req.params.id), currentUserId(req));
        if (!deleted) {
            res.status(404).json({ error: "PPE record not found" });
            return;
        }
        res.json({
            message: "PPE record moved to the recycle bin",
            id: deleted.id,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.deletePPETransactionController = deletePPETransactionController;
const listArchivedPPETransactions = async (req, res) => {
    try {
        res.json(await (0, ppeTransaction_1.getArchivedPPETransactions)());
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.listArchivedPPETransactions = listArchivedPPETransactions;
const restorePPETransactionController = async (req, res) => {
    try {
        const restored = await (0, ppeTransaction_1.restorePPETransaction)(Number(req.params.id));
        if (!restored) {
            res.status(404).json({ error: "Deleted PPE record not found" });
            return;
        }
        res.json({ message: "PPE record restored", id: restored.id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
};
exports.restorePPETransactionController = restorePPETransactionController;
