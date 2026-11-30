"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTrainingRecord = createTrainingRecord;
exports.getTrainingRecords = getTrainingRecords;
exports.getTrainingRecordById = getTrainingRecordById;
exports.attachFileToTrainingRecord = attachFileToTrainingRecord;
exports.updateTrainingRecord = updateTrainingRecord;
exports.softDeleteTrainingRecord = softDeleteTrainingRecord;
exports.getArchivedTrainingRecords = getArchivedTrainingRecords;
exports.restoreTrainingRecord = restoreTrainingRecord;
const db_1 = __importDefault(require("../config/db"));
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
async function createTrainingRecord(data, file) {
    const result = await db_1.default.query(`
    INSERT INTO training_records (
      employee_id, training_type, certificate_name, provider,
      training_category, is_legally_required, completion_date, expiry_date,
      file_blob_name, file_name, file_size, file_mime_type
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    RETURNING id
    `, [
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
    ]);
    return getTrainingRecordById(result.rows[0].id);
}
async function getTrainingRecords(filters) {
    const conditions = ["tr.deleted_at IS NULL"];
    const values = [];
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
    const result = await db_1.default.query(`${SELECT_BASE} ${whereClause} ORDER BY tr.expiry_date ASC`, values);
    return result.rows;
}
async function getTrainingRecordById(id) {
    const result = await db_1.default.query(`${SELECT_BASE} WHERE tr.id = $1 AND tr.deleted_at IS NULL`, [id]);
    return result.rows[0] || null;
}
async function attachFileToTrainingRecord(id, file) {
    await db_1.default.query(`UPDATE training_records
        SET file_blob_name=$1, file_name=$2, file_size=$3, file_mime_type=$4, updated_at=NOW()
      WHERE id=$5 AND deleted_at IS NULL`, [file.blobName, file.fileName, file.fileSize, file.mimeType, id]);
    return getTrainingRecordById(id);
}
async function updateTrainingRecord(id, data) {
    const fields = [];
    const values = [];
    const fieldMap = {
        trainingType: "training_type",
        certificateName: "certificate_name",
        provider: "provider",
        trainingCategory: "training_category",
        isLegallyRequired: "is_legally_required",
        completionDate: "completion_date",
        expiryDate: "expiry_date",
    };
    for (const [key, column] of Object.entries(fieldMap)) {
        if (data[key] !== undefined) {
            values.push(data[key]);
            fields.push(`${column} = $${values.length}`);
        }
    }
    if (fields.length === 0) {
        return getTrainingRecordById(id);
    }
    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);
    await db_1.default.query(`UPDATE training_records SET ${fields.join(", ")} WHERE id = $${values.length}`, values);
    return getTrainingRecordById(id);
}
async function softDeleteTrainingRecord(id, userId) {
    const r = await db_1.default.query(`UPDATE training_records SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id, userId]);
    return r.rows[0] || null;
}
async function getArchivedTrainingRecords() {
    const r = await db_1.default.query(`SELECT tr.id, tr.certificate_name, tr.provider, tr.deleted_at,
            e.full_name AS employee_name, e.employee_number, e.site_location
       FROM training_records tr JOIN employees e ON e.id = tr.employee_id
      WHERE tr.deleted_at IS NOT NULL ORDER BY tr.deleted_at DESC`);
    return r.rows;
}
async function restoreTrainingRecord(id) {
    const r = await db_1.default.query(`UPDATE training_records SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`, [id]);
    return r.rows[0] || null;
}
