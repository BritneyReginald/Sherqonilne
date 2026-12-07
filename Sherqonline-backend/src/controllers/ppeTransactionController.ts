import { Request, Response } from "express";

import {
  createPPETransactions,
  getPPETransactions,
  getPPETransactionById,
  updatePPETransaction,
  IssuePPEItem,
  softDeletePPETransaction,
  getArchivedPPETransactions,
  restorePPETransaction,
} from "../models/ppeTransaction";

import { siteIdsFor, isStaff } from "../middleware/siteScope";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const issuePPE = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      employeeId,
      employeeName,
      jobTitle,
      siteLocation,
      items,
      signatureData,
    } = req.body;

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

    const parsedItems: IssuePPEItem[] = items.map((item: any) => ({
      itemId: Number(item.itemId),
      size: item.size || null,
      condition: item.condition || "new",
    }));

    let catalogueSiteId: number | null = null;
    if (!isStaff(req)) {
      catalogueSiteId = siteIdsFor(req)?.[0] ?? null;
      if (!catalogueSiteId) {
        res.status(403).json({ error: "No site is linked to this account" });
        return;
      }
    }

    const created = await createPPETransactions({
      employeeId: Number(employeeId),
      employeeName,
      jobTitle,
      siteLocation,
      items: parsedItems,
      signatureData,
      catalogueSiteId,
    });

    res.status(201).json(created);
  } catch (err: any) {
    // err.status is set for expected failures (missing size, out of stock,
    // unknown item) so the user sees the real message, not a generic 500.
    if (!err.status) console.error(err);
    res
      .status(err.status || 500)
      .json({ error: err.message, detail: err.detail, code: err.code });
  }
};

// PATCH /ppe/transactions/:id   (RSS staff only)
// body: { itemId, condition, size?, issueDate }
// Site access is checked by router.param("id", ...) in the router.
export const editPPETransactionController = async (
  req: Request,
  res: Response,
): Promise<void> => {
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
    if (
      typeof issueDate !== "string" ||
      !DATE_RE.test(issueDate) ||
      Number.isNaN(Date.parse(issueDate))
    ) {
      res.status(400).json({ error: "Issue date must be YYYY-MM-DD" });
      return;
    }

    const updated = await updatePPETransaction(Number(req.params.id), {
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
  } catch (err: any) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const getAllPPETransactions = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const transactions = await getPPETransactions({
      employeeId: req.query.employeeId
        ? Number(req.query.employeeId)
        : undefined,
      category: req.query.category as string | undefined,
      siteLocation: req.query.site as string | undefined,
      siteIds: siteIdsFor(req),
    });

    res.json(transactions);
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

// By-id access is site-checked by router.param("id", ...) in the router.
export const getPPETransaction = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const transaction = await getPPETransactionById(Number(req.params.id));
    if (!transaction) {
      res.status(404).json({ message: "PPE transaction not found" });
      return;
    }
    res.json(transaction);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

// Returns the logged-in user's id (set by authenticate). Used only to
// record deleted_by; it is NOT a permission check.
const currentUserId = (req: Request): number | null =>
  ((req as any).user as { id?: number } | undefined)?.id ?? null;

export const deletePPETransactionController = async (
  req: Request,
  res: Response,
) => {
  try {
    const deleted = await softDeletePPETransaction(
      Number(req.params.id),
      currentUserId(req),
    );
    if (!deleted) {
      res.status(404).json({ error: "PPE record not found" });
      return;
    }
    res.json({
      message: "PPE record moved to the recycle bin",
      id: deleted.id,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

export const listArchivedPPETransactions = async (
  req: Request,
  res: Response,
) => {
  try {
    res.json(await getArchivedPPETransactions());
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

export const restorePPETransactionController = async (
  req: Request,
  res: Response,
) => {
  try {
    const restored = await restorePPETransaction(Number(req.params.id));
    if (!restored) {
      res.status(404).json({ error: "Deleted PPE record not found" });
      return;
    }
    res.json({ message: "PPE record restored", id: restored.id });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};