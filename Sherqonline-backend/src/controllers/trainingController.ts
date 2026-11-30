import { Request, Response } from "express";

import {
  createTrainingRecord,
  getTrainingRecords,
  getTrainingRecordById,
  updateTrainingRecord,
  softDeleteTrainingRecord,
  TrainingRecordInput,
  attachFileToTrainingRecord,
  getArchivedTrainingRecords,
  restoreTrainingRecord,
} from "../models/trainingRecord";

import {
  uploadTrainingCertificate as uploadToAzure,
  getTrainingCertificateSasUrl,
  deleteTrainingCertificate,
} from "../services/azureBlobTraining";

import { siteIdsFor } from "../middleware/siteScope";

function parseTrainingBody(body: any): TrainingRecordInput {
  return {
    employeeId: Number(body.employeeId),
    trainingType: body.trainingType || null,
    certificateName: body.certificateName,
    provider: body.provider,
    trainingCategory: body.trainingCategory || "Safety",
    isLegallyRequired:
      body.isLegallyRequired === true || body.isLegallyRequired === "true",
    completionDate: body.completionDate,
    expiryDate: body.expiryDate,
  };
}

export const addTrainingRecord = async (
  req: Request,
  res: Response,
): Promise<void> => {
  let fileMeta: any = null;
  try {
    const data = parseTrainingBody(req.body);
    if (
      !data.employeeId ||
      !data.certificateName ||
      !data.provider ||
      !data.completionDate ||
      !data.expiryDate
    ) {
      res
        .status(400)
        .json({
          error:
            "employeeId, certificateName, provider, completionDate, and expiryDate are required",
        });
      return;
    }
    if (req.file) {
      fileMeta = await uploadToAzure(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        data.employeeId,
      );
    }
    res.status(201).json(await createTrainingRecord(data, fileMeta));
  } catch (err: any) {
    if (fileMeta?.blobName)
      await deleteTrainingCertificate(fileMeta.blobName).catch(() => {});
    console.error(err);
    res
      .status(500)
      .json({ error: err.message, detail: err.detail, code: err.code });
  }
};

export const getAllTrainingRecords = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const records = await getTrainingRecords({
      employeeId: req.query.employeeId
        ? Number(req.query.employeeId)
        : undefined,
      siteLocation: req.query.site as string | undefined,
      siteIds: siteIdsFor(req),
    });

    res.json(records);
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

// By-id access (including /file) is site-checked by router.param("id").
export const getTrainingRecord = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const record = await getTrainingRecordById(Number(req.params.id));
    if (!record) {
      res.status(404).json({ message: "Training record not found" });
      return;
    }
    res.json(record);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

const currentUserId = (req: Request): number | null =>
  ((req as any).user as { id?: number } | undefined)?.id ?? null;

export const editTrainingRecord = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const existing = await getTrainingRecordById(id);
    if (!existing) { res.status(404).json({ message: "Training record not found" }); return; }

    const b = req.body;
    const u: Partial<TrainingRecordInput> = {};
    if (b.trainingType !== undefined) u.trainingType = b.trainingType || null;
    if (b.certificateName !== undefined) u.certificateName = b.certificateName;
    if (b.provider !== undefined) u.provider = b.provider;
    if (b.trainingCategory !== undefined) u.trainingCategory = b.trainingCategory || "Safety";
    if (b.isLegallyRequired !== undefined) u.isLegallyRequired = b.isLegallyRequired === true || b.isLegallyRequired === "true";
    if (b.completionDate !== undefined) u.completionDate = b.completionDate;
    if (b.expiryDate !== undefined) u.expiryDate = b.expiryDate;

    let record = await updateTrainingRecord(id, u);

    if (req.file) {
      const meta = await uploadToAzure(req.file.buffer, req.file.originalname, req.file.mimetype, existing.employee_id);
      record = await attachFileToTrainingRecord(id, meta);
      if (existing.file_blob_name) await deleteTrainingCertificate(existing.file_blob_name).catch(() => {});
    }
    res.json(record);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

// replaces deleteTrainingRecordController; the blob is KEPT so restore works
export const deleteTrainingRecordController = async (req: Request, res: Response): Promise<void> => {
  try {
    const deleted = await softDeleteTrainingRecord(Number(req.params.id), currentUserId(req));
    if (!deleted) { res.status(404).json({ message: "Training record not found" }); return; }
    res.json({ message: "Training record moved to the archive", id: deleted.id });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
};

export const listArchivedTrainingRecords = async (_req: Request, res: Response) => {
  try { res.json(await getArchivedTrainingRecords()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
};

export const restoreTrainingRecordController = async (req: Request, res: Response) => {
  try {
    const restored = await restoreTrainingRecord(Number(req.params.id));
    if (!restored) { res.status(404).json({ message: "Archived training record not found" }); return; }
    res.json({ message: "Training record restored", id: restored.id });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
};

export const getTrainingRecordFileUrl = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const record = await getTrainingRecordById(Number(req.params.id));

    if (!record || !record.file_blob_name) {
      res
        .status(404)
        .json({ message: "No certificate attached to this record" });
      return;
    }

    const url = getTrainingCertificateSasUrl(record.file_blob_name);
    res.json({ url, fileName: record.file_name, expiresInMinutes: 10 });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};
