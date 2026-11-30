import pool from "../config/db";

export interface TrainingRecordInput {
  employeeId: number;
  trainingType?: "internal" | "external" | null;
  certificateName: string;
  provider: string;
  trainingCategory: string;
  isLegallyRequired: boolean;
  completionDate: string;
  expiryDate: string;
}

export interface TrainingFileMeta {
  blobName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

const SELECT_BASE = `
  SELECT
    tr.id,
    tr.employee_id,
    e.employee_number    AS work_id,
    e.full_name           AS employee_name,
    e.site_location,
    e.site_id,
    tr.training_type,
    tr.certificate_name,
    tr.provider,
    tr.training_category,
    tr.is_legally_required,
    tr.completion_date,
    tr.expiry_date,
    tr.file_blob_name,
    tr.file_name,
    tr.file_size,
    tr.file_mime_type,
    tr.created_at,
    tr.updated_at
  FROM training_records tr
  JOIN employees e ON e.id = tr.employee_id
`;

export async function createTrainingRecord(
  data: TrainingRecordInput,
  file?: TrainingFileMeta | null,
) {
  const result = await pool.query(
    `
    INSERT INTO training_records (
      employee_id, training_type, certificate_name, provider,
      training_category, is_legally_required, completion_date, expiry_date,
      file_blob_name, file_name, file_size, file_mime_type
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    RETURNING id
    `,
    [
      data.employeeId,
      data.trainingType || null,
      data.certificateName,
      data.provider,
      data.trainingCategory || "Safety",
      data.isLegallyRequired,
      data.completionDate,
      data.expiryDate,
      file?.blobName || null,
      file?.fileName || null,
      file?.fileSize || null,
      file?.mimeType || null,
    ],
  );

  return getTrainingRecordById(result.rows[0].id);
}

export async function getTrainingRecords(filters: {
  employeeId?: number;
  siteLocation?: string;
  /** undefined = all sites (staff); array = only these sites */
  siteIds?: number[];
}) {
  const conditions: string[] = ["tr.deleted_at IS NULL"];
  const values: any[] = [];

  if (filters.siteIds) {
    values.push(filters.siteIds);
    conditions.push(`e.site_id = ANY($${values.length}::int[])`);
  }

  if (filters.employeeId) {
    values.push(filters.employeeId);
    conditions.push(`tr.employee_id = $${values.length}`);
  }

  if (filters.siteLocation && filters.siteLocation !== "All Sites") {
    values.push(filters.siteLocation);
    conditions.push(`e.site_location = $${values.length}`);
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const result = await pool.query(
    `${SELECT_BASE} ${whereClause} ORDER BY tr.expiry_date ASC`,
    values,
  );

  return result.rows;
}

export async function getTrainingRecordById(id: number) {
  const result = await pool.query(
    `${SELECT_BASE} WHERE tr.id = $1 AND tr.deleted_at IS NULL`,
    [id],
  );
  return result.rows[0] || null;
}

export async function attachFileToTrainingRecord(
  id: number,
  file: TrainingFileMeta,
) {
  await pool.query(
    `UPDATE training_records
        SET file_blob_name=$1, file_name=$2, file_size=$3, file_mime_type=$4, updated_at=NOW()
      WHERE id=$5 AND deleted_at IS NULL`,
    [file.blobName, file.fileName, file.fileSize, file.mimeType, id],
  );
  return getTrainingRecordById(id);
}

export async function updateTrainingRecord(
  id: number,
  data: Partial<TrainingRecordInput>,
) {
  const fields: string[] = [];
  const values: any[] = [];

  const fieldMap: Record<string, string> = {
    trainingType: "training_type",
    certificateName: "certificate_name",
    provider: "provider",
    trainingCategory: "training_category",
    isLegallyRequired: "is_legally_required",
    completionDate: "completion_date",
    expiryDate: "expiry_date",
  };

  for (const [key, column] of Object.entries(fieldMap)) {
    if (data[key as keyof TrainingRecordInput] !== undefined) {
      values.push(data[key as keyof TrainingRecordInput]);
      fields.push(`${column} = $${values.length}`);
    }
  }

  if (fields.length === 0) {
    return getTrainingRecordById(id);
  }

  fields.push(`updated_at = CURRENT_TIMESTAMP`);
  values.push(id);

  await pool.query(
    `UPDATE training_records SET ${fields.join(", ")} WHERE id = $${values.length}`,
    values,
  );

  return getTrainingRecordById(id);
}

export async function softDeleteTrainingRecord(
  id: number,
  userId: number | null,
) {
  const r = await pool.query(
    `UPDATE training_records SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [id, userId],
  );
  return r.rows[0] || null;
}

export async function getArchivedTrainingRecords() {
  const r = await pool.query(
    `SELECT tr.id, tr.certificate_name, tr.provider, tr.deleted_at,
            e.full_name AS employee_name, e.employee_number, e.site_location
       FROM training_records tr JOIN employees e ON e.id = tr.employee_id
      WHERE tr.deleted_at IS NOT NULL ORDER BY tr.deleted_at DESC`,
  );
  return r.rows;
}

export async function restoreTrainingRecord(id: number) {
  const r = await pool.query(
    `UPDATE training_records SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`,
    [id],
  );
  return r.rows[0] || null;
}
