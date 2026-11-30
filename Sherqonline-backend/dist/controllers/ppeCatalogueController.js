"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.addStockByNameController = exports.getPPETypes = exports.deleteCatalogueItemController = exports.editCatalogueItem = exports.getCatalogueItem = exports.getAllCatalogueItems = exports.addCatalogueItem = void 0;
const ppeCatalogue_1 = require("../models/ppeCatalogue");
const ppeSizes_1 = require("../config/ppeSizes");
const ppeTypes_1 = require("../config/ppeTypes");
const siteScope_1 = require("../middleware/siteScope");
// Whose stock is this request about?
//  - client: always their own site (never read from the request)
//  - staff:  RSS stock, or a client's if ?siteId= is passed
const ownerSiteId = (req) => {
    if ((0, siteScope_1.isStaff)(req)) {
        const q = Number(req.query.siteId ?? req.body?.siteId);
        return Number.isInteger(q) && q > 0 ? q : null;
    }
    const id = (0, siteScope_1.siteIdsFor)(req)?.[0];
    if (!id) {
        throw Object.assign(new Error("No site is linked to this account"), {
            status: 403,
        });
    }
    return id;
};
// Staff can open any item; a client only their own site's.
const loadOwnedItem = async (req) => {
    const item = await (0, ppeCatalogue_1.getCatalogueItemById)(Number(req.params.id));
    if (!item)
        return null;
    if (!(0, siteScope_1.isStaff)(req) && item.site_id !== ownerSiteId(req))
        return null;
    return item;
};
const fail = (res, err) => {
    if (!err.status)
        console.error(err);
    res.status(err.status || 500).json({ error: err.message });
};
function parseCatalogueBody(body) {
    return {
        itemName: String(body.itemName || "").trim(),
        category: String(body.category || "").trim(),
        sizeType: (0, ppeSizes_1.isSizeType)(body.sizeType) ? body.sizeType : "none",
        replacementDays: Number(body.replacementDays) || 180,
        minStockLevel: Number(body.minStockLevel) || 0,
    };
}
function parseCatalogueUpdate(body) {
    const out = {};
    if (body.itemName !== undefined)
        out.itemName = String(body.itemName).trim();
    if (body.category !== undefined)
        out.category = String(body.category).trim();
    if (body.sizeType !== undefined && (0, ppeSizes_1.isSizeType)(body.sizeType))
        out.sizeType = body.sizeType;
    if (body.replacementDays !== undefined)
        out.replacementDays = Number(body.replacementDays) || 180;
    if (body.minStockLevel !== undefined)
        out.minStockLevel = Number(body.minStockLevel) || 0;
    return out;
}
const addCatalogueItem = async (req, res) => {
    try {
        const data = parseCatalogueBody(req.body);
        if (!data.itemName || !data.category) {
            res.status(400).json({ error: "itemName and category are required" });
            return;
        }
        res.status(201).json(await (0, ppeCatalogue_1.createCatalogueItem)(data));
    }
    catch (err) {
        fail(res, err);
    }
};
exports.addCatalogueItem = addCatalogueItem;
const getAllCatalogueItems = async (req, res) => {
    try {
        res.json(await (0, ppeCatalogue_1.getCatalogueItems)(ownerSiteId(req), req.query.category));
    }
    catch (err) {
        fail(res, err);
    }
};
exports.getAllCatalogueItems = getAllCatalogueItems;
const getCatalogueItem = async (req, res) => {
    try {
        const item = await loadOwnedItem(req);
        if (!item) {
            res.status(404).json({ message: "Catalogue item not found" });
            return;
        }
        res.json(item);
    }
    catch (err) {
        fail(res, err);
    }
};
exports.getCatalogueItem = getCatalogueItem;
const editCatalogueItem = async (req, res) => {
    try {
        if (!(await loadOwnedItem(req))) {
            res.status(404).json({ message: "Catalogue item not found" });
            return;
        }
        let updates = parseCatalogueUpdate(req.body);
        if (!(0, siteScope_1.isStaff)(req)) {
            // Clients may only tune the cycle and minimum, never name/category/sizing
            updates = {
                replacementDays: updates.replacementDays,
                minStockLevel: updates.minStockLevel,
            };
        }
        const item = await (0, ppeCatalogue_1.updateCatalogueItem)(Number(req.params.id), updates);
        res.json(item);
    }
    catch (err) {
        fail(res, err);
    }
};
exports.editCatalogueItem = editCatalogueItem;
// POST /ppe/catalogue/:id/stock
// body: { mode: "add" | "set", entries: [{ size?: "9", quantity: 4 }, ...] }
// export const updateStockController = async (req: Request, res: Response): Promise<void> => {
//   try {
//     const mode = req.body.mode === "set" ? "set" : "add";
//     const entries = Array.isArray(req.body.entries) ? req.body.entries : [];
//     if (entries.length === 0) {
//       res.status(400).json({ error: "Enter at least one quantity." });
//       return;
//     }
//     res.json(await applyStock(Number(req.params.id), mode, entries));
//   } catch (err) {
//     fail(res, err);
//   }
// };
const deleteCatalogueItemController = async (req, res) => {
    try {
        const deleted = await (0, ppeCatalogue_1.deleteCatalogueItem)(Number(req.params.id));
        if (!deleted) {
            res.status(404).json({ message: "Catalogue item not found" });
            return;
        }
        res.json({ message: "Catalogue item permanently deleted", id: deleted.id });
    }
    catch (err) {
        fail(res, err);
    }
};
exports.deleteCatalogueItemController = deleteCatalogueItemController;
// GET /ppe/catalogue/types: the dropdown list
const getPPETypes = async (_req, res) => {
    res.json(ppeTypes_1.PPE_TYPES);
};
exports.getPPETypes = getPPETypes;
// POST /ppe/catalogue/stock
// body: { itemName: "Safety Boots", mode: "add" | "set", entries: [{ size?: "9", quantity: 4 }] }
const addStockByNameController = async (req, res) => {
    try {
        const mode = req.body.mode === "set" ? "set" : "add";
        const entries = Array.isArray(req.body.entries) ? req.body.entries : [];
        if (!req.body.itemName) {
            res.status(400).json({ error: "Choose a PPE item." });
            return;
        }
        if (entries.length === 0) {
            res.status(400).json({ error: "Enter at least one quantity." });
            return;
        }
        res.json(await (0, ppeCatalogue_1.stockByName)(String(req.body.itemName), mode, entries, ownerSiteId(req)));
    }
    catch (err) {
        fail(res, err);
    }
};
exports.addStockByNameController = addStockByNameController;
