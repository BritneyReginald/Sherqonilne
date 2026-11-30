// controllers/ppeCatalogueController.ts
import { Request, Response } from "express";
import {
  createCatalogueItem,
  getCatalogueItems,
  getCatalogueItemById,
  updateCatalogueItem,
  deleteCatalogueItem,
  stockByName,
  CatalogueItemInput,
} from "../models/ppeCatalogue";
import { isSizeType } from "../config/ppeSizes";
import { PPE_TYPES } from "../config/ppeTypes";
import { siteIdsFor, isStaff } from "../middleware/siteScope";

// Whose stock is this request about?
//  - client: always their own site (never read from the request)
//  - staff:  RSS stock, or a client's if ?siteId= is passed
const ownerSiteId = (req: Request): number | null => {
  if (isStaff(req)) {
    const q = Number(req.query.siteId ?? req.body?.siteId);
    return Number.isInteger(q) && q > 0 ? q : null;
  }
  const id = siteIdsFor(req)?.[0];
  if (!id) {
    throw Object.assign(new Error("No site is linked to this account"), {
      status: 403,
    });
  }
  return id;
};

// Staff can open any item; a client only their own site's.
const loadOwnedItem = async (req: Request) => {
  const item = await getCatalogueItemById(Number(req.params.id));
  if (!item) return null;
  if (!isStaff(req) && item.site_id !== ownerSiteId(req)) return null;
  return item;
};

const fail = (res: Response, err: any) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.message });
};

function parseCatalogueBody(body: any): CatalogueItemInput {
  return {
    itemName: String(body.itemName || "").trim(),
    category: String(body.category || "").trim(),
    sizeType: isSizeType(body.sizeType) ? body.sizeType : "none",
    replacementDays: Number(body.replacementDays) || 180,
    minStockLevel: Number(body.minStockLevel) || 0,
  };
}

function parseCatalogueUpdate(body: any): Partial<CatalogueItemInput> {
  const out: Partial<CatalogueItemInput> = {};
  if (body.itemName !== undefined) out.itemName = String(body.itemName).trim();
  if (body.category !== undefined) out.category = String(body.category).trim();
  if (body.sizeType !== undefined && isSizeType(body.sizeType))
    out.sizeType = body.sizeType;
  if (body.replacementDays !== undefined)
    out.replacementDays = Number(body.replacementDays) || 180;
  if (body.minStockLevel !== undefined)
    out.minStockLevel = Number(body.minStockLevel) || 0;
  return out;
}

export const addCatalogueItem = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const data = parseCatalogueBody(req.body);
    if (!data.itemName || !data.category) {
      res.status(400).json({ error: "itemName and category are required" });
      return;
    }
    res.status(201).json(await createCatalogueItem(data));
  } catch (err) {
    fail(res, err);
  }
};

export const getAllCatalogueItems = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    res.json(
      await getCatalogueItems(
        ownerSiteId(req),
        req.query.category as string | undefined,
      ),
    );
  } catch (err) {
    fail(res, err);
  }
};

export const getCatalogueItem = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const item = await loadOwnedItem(req);
    if (!item) {
      res.status(404).json({ message: "Catalogue item not found" });
      return;
    }
    res.json(item);
  } catch (err) {
    fail(res, err);
  }
};

export const editCatalogueItem = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    if (!(await loadOwnedItem(req))) {
      res.status(404).json({ message: "Catalogue item not found" });
      return;
    }
    let updates = parseCatalogueUpdate(req.body);
    if (!isStaff(req)) {
      // Clients may only tune the cycle and minimum, never name/category/sizing
      updates = {
        replacementDays: updates.replacementDays,
        minStockLevel: updates.minStockLevel,
      };
    }
    const item = await updateCatalogueItem(Number(req.params.id), updates);
    res.json(item);
  } catch (err) {
    fail(res, err);
  }
};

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

export const deleteCatalogueItemController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const deleted = await deleteCatalogueItem(Number(req.params.id));
    if (!deleted) {
      res.status(404).json({ message: "Catalogue item not found" });
      return;
    }
    res.json({ message: "Catalogue item permanently deleted", id: deleted.id });
  } catch (err) {
    fail(res, err);
  }
};

// GET /ppe/catalogue/types: the dropdown list
export const getPPETypes = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  res.json(PPE_TYPES);
};

// POST /ppe/catalogue/stock
// body: { itemName: "Safety Boots", mode: "add" | "set", entries: [{ size?: "9", quantity: 4 }] }
export const addStockByNameController = async (
  req: Request,
  res: Response,
): Promise<void> => {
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
    res.json(
      await stockByName(
        String(req.body.itemName),
        mode,
        entries,
        ownerSiteId(req),
      ),
    );
  } catch (err) {
    fail(res, err);
  }
};
