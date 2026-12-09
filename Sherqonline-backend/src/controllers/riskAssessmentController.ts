import { Request, Response } from "express";

import {
  createRiskAssessment,
  getRiskAssessments,
  getRiskAssessmentById,
  updateRiskAssessment,
  softDeleteRiskAssessment,
  getArchivedRiskAssessments,
  restoreRiskAssessment,
} from "../models/riskAssessment";

import { resolveSite } from "../models/siteResolver";
import { siteIdsFor } from "../middleware/siteScope";

import {
  uploadRiskAssessmentLogo,
  uploadRiskAssessmentPdf,
  getRiskAssessmentFileSasUrl,
  deleteRiskAssessmentFile,
} from "../config/riskAssessmentBlob";

function withFileUrls(row: any) {
  return {
    ...row,
    company_logo_url: row.company_logo_blob_name
      ? getRiskAssessmentFileSasUrl(row.company_logo_blob_name)
      : null,
    pdf_url: row.pdf_blob_name
      ? getRiskAssessmentFileSasUrl(row.pdf_blob_name)
      : null,
  };
}

// The logged-in user's id (set by authenticate). Used only to record
// deleted_by; it is NOT a permission check.
const currentUserId = (req: Request): number | null =>
  ((req as any).user as { id?: number } | undefined)?.id ?? null;

export const addRiskAssessment = async (req: Request, res: Response) => {
  try {
    // Every assessment must belong to a site, otherwise no client would
    // ever see it.
    const site = await resolveSite({ siteId: req.body.siteId });
    if (!site.id) {
      return res.status(400).json({ message: "siteId is required" });
    }

    const saved = await createRiskAssessment({
      ...req.body,
      siteId: site.id,
      linkedSite: site.name,
    });
    res.status(201).json(withFileUrls(saved));
  } catch (error: any) {
    console.error("Failed to create risk assessment:", error);
    res
      .status(error.status ?? 500)
      .json({ message: error.message || "Failed to create risk assessment" });
  }
};

export const getAllRiskAssessments = async (req: Request, res: Response) => {
  try {
    const rows = await getRiskAssessments(siteIdsFor(req));
    res.json(rows.map(withFileUrls));
  } catch (error: any) {
    console.error("Failed to fetch risk assessments:", error);
    res.status(500).json({ message: error.message || "Failed to fetch risk assessments" });
  }
};

// By-id access is site-checked by router.param("id", ...) in the router.
export const getRiskAssessment = async (req: Request, res: Response) => {
  try {
    const row = await getRiskAssessmentById(Number(req.params.id));
    if (!row) return res.status(404).json({ message: "Risk assessment not found" });
    res.json(withFileUrls(row));
  } catch (error: any) {
    console.error("Failed to fetch risk assessment:", error);
    res.status(500).json({ message: error.message || "Failed to fetch risk assessment" });
  }
};

export const editRiskAssessment = async (req: Request, res: Response) => {
  try {
    // Files are only ever set by the upload endpoints, and linkedSite is
    // always derived from siteId, so none of these are accepted as-is.
    const {
      companyLogoBlobName,
      companyLogoFileName,
      companyLogoSize,
      companyLogoMimeType,
      pdfBlobName,
      pdfFileName,
      pdfSize,
      pdfMimeType,
      linkedSite,
      ...safe
    } = req.body;

    const updates: Record<string, any> = { ...safe };

    if (safe.siteId) {
      const site = await resolveSite({ siteId: safe.siteId });
      updates.siteId = site.id;
      updates.linkedSite = site.name;
    } else {
      delete updates.siteId;
    }

    const updated = await updateRiskAssessment(Number(req.params.id), updates);
    if (!updated) return res.status(404).json({ message: "Risk assessment not found" });
    res.json(withFileUrls(updated));
  } catch (error: any) {
    console.error("Failed to update risk assessment:", error);
    res
      .status(error.status ?? 500)
      .json({ message: error.message || "Failed to update risk assessment" });
  }
};

// Moves the assessment to the recycle bin. The logo and PDF blobs are KEPT
// so a restore brings the assessment back complete.
export const deleteRiskAssessmentController = async (
  req: Request,
  res: Response,
) => {
  try {
    const deleted = await softDeleteRiskAssessment(
      Number(req.params.id),
      currentUserId(req),
    );
    if (!deleted) return res.status(404).json({ message: "Risk assessment not found" });

    res.json({ id: deleted.id });
  } catch (error: any) {
    console.error("Failed to delete risk assessment:", error);
    res.status(500).json({ message: error.message || "Failed to delete risk assessment" });
  }
};

/** GET /risk-assessments/archived  (RSS staff only) */
export const listArchivedRiskAssessments = async (
  _req: Request,
  res: Response,
) => {
  try {
    res.json(await getArchivedRiskAssessments());
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

/** POST /risk-assessments/:id/restore  (RSS staff only) */
export const restoreRiskAssessmentController = async (
  req: Request,
  res: Response,
) => {
  try {
    const restored = await restoreRiskAssessment(Number(req.params.id));
    if (!restored) {
      return res
        .status(404)
        .json({ message: "Deleted risk assessment not found" });
    }
    res.json({ id: restored.id });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const uploadLogoController = async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ message: "No file provided" });

    const raId = Number(req.params.id);
    const existing = await getRiskAssessmentById(raId);
    if (!existing) return res.status(404).json({ message: "Risk assessment not found" });

    if (existing.company_logo_blob_name) {
      await deleteRiskAssessmentFile(existing.company_logo_blob_name).catch((err) =>
        console.error("Failed to delete previous logo:", err),
      );
    }

    const uploaded = await uploadRiskAssessmentLogo(
      file.buffer,
      file.originalname,
      file.mimetype,
      raId,
    );

    const updated = await updateRiskAssessment(raId, {
      companyLogoBlobName: uploaded.blobName,
      companyLogoFileName: uploaded.fileName,
      companyLogoSize: uploaded.fileSize,
      companyLogoMimeType: uploaded.mimeType,
    });

    res.json(withFileUrls(updated));
  } catch (error: any) {
    console.error("Failed to upload logo:", error);
    res.status(500).json({ message: error.message || "Failed to upload logo" });
  }
};

export const uploadPdfController = async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ message: "No file provided" });

    const raId = Number(req.params.id);
    const existing = await getRiskAssessmentById(raId);
    if (!existing) return res.status(404).json({ message: "Risk assessment not found" });

    if (existing.pdf_blob_name) {
      await deleteRiskAssessmentFile(existing.pdf_blob_name).catch((err) =>
        console.error("Failed to delete previous PDF:", err),
      );
    }

    const uploaded = await uploadRiskAssessmentPdf(
      file.buffer,
      file.originalname,
      file.mimetype,
      raId,
    );

    const updated = await updateRiskAssessment(raId, {
      pdfBlobName: uploaded.blobName,
      pdfFileName: uploaded.fileName,
      pdfSize: uploaded.fileSize,
      pdfMimeType: uploaded.mimeType,
    });

    res.json(withFileUrls(updated));
  } catch (error: any) {
    console.error("Failed to upload PDF:", error);
    res.status(500).json({ message: error.message || "Failed to upload PDF" });
  }
};