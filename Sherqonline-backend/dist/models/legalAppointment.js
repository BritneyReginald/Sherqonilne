"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.restoreLegalAppointment = exports.getArchivedLegalAppointments = exports.softDeleteLegalAppointment = exports.updateLegalAppointment = exports.createLegalAppointment = exports.getLegalAppointments = exports.getLegalAppointmentById = exports.LEGAL_APPOINTMENT_TYPES = void 0;
const db_1 = __importDefault(require("../config/db"));
/**
 * Single source of truth for the appointment types the backend accepts.
 * Must match appointmentTypeMap on the frontend and the CHECK constraint
 * in initializeDatabase (legal_appointments_appointment_type_check).
 */
exports.LEGAL_APPOINTMENT_TYPES = [
    "First Aid Officer",
    "HSE/SHE Representative",
    "Incident Investigator",
    "Fire Fighter",
    "Forklift Operator",
    "Excavator Operator",
    "Supervisor",
    "PPE Inspector",
    "GMR 2(1) Appointee",
];
/**
 * Single-appointment read. Joins sites so the letter can use the
 * site's registered logo (returned as `site_logo`). The list query
 * below deliberately does NOT join it, so the register doesn't ship
 * a logo for every row.
 */
const getLegalAppointmentById = async (id) => {
    const result = await db_1.default.query(`
    SELECT la.*, s.logo AS site_logo
    FROM legal_appointments la
    LEFT JOIN sites s ON s.id = la.site_id
    WHERE la.id = $1 AND la.deleted_at IS NULL
    `, [id]);
    return result.rows[0];
};
exports.getLegalAppointmentById = getLegalAppointmentById;
/**
 * siteIds undefined  -> every appointment (RSS staff)
 * siteIds number[]   -> only those sites (clients etc.)
 */
const getLegalAppointments = async (siteIds) => {
    const result = siteIds
        ? await db_1.default.query("SELECT * FROM legal_appointments WHERE deleted_at IS NULL AND site_id = ANY($1::int[]) ORDER BY id DESC", [siteIds])
        : await db_1.default.query("SELECT * FROM legal_appointments WHERE deleted_at IS NULL ORDER BY id DESC");
    return result.rows;
};
exports.getLegalAppointments = getLegalAppointments;
const createLegalAppointment = async (input) => {
    if (!exports.LEGAL_APPOINTMENT_TYPES.includes(input.appointmentType)) {
        throw new Error(`Unsupported appointment type: ${input.appointmentType}`);
    }
    const result = await db_1.default.query(`
    INSERT INTO legal_appointments (
      employee_id,
      employee_name,
      employee_number,
      job_title,
      appointment_type,
      legal_section,
      department,
      site_id,
      site_name,
      appointer_name,
      start_date,
      end_date,
      status,
      signature_status,
      reports_to,
      reports_to_id,
      delegated_authority_scope,
      hierarchy_level
    )
    VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9,
      $10, $11, $12, $13, $14, $15, $16, $17, $18
    )
    RETURNING id
    `, [
        input.employeeId ?? null,
        input.employeeName,
        input.employeeNumber || null,
        input.jobTitle || null,
        input.appointmentType,
        input.legalSection,
        input.department || "Health & Safety",
        input.siteId ?? null,
        input.siteName || null,
        input.appointerName || null,
        input.startDate || null,
        input.endDate || null,
        input.status || "Active",
        input.signatureStatus || "Pending",
        input.reportsTo || null,
        input.reportsToId || null,
        input.delegatedAuthorityScope || "Health & Safety",
        input.hierarchyLevel ?? 4,
    ]);
    return (0, exports.getLegalAppointmentById)(result.rows[0].id);
};
exports.createLegalAppointment = createLegalAppointment;
const updateLegalAppointment = async (id, updates) => {
    if (updates.appointmentType !== undefined &&
        !exports.LEGAL_APPOINTMENT_TYPES.includes(updates.appointmentType)) {
        throw new Error(`Unsupported appointment type: ${updates.appointmentType}`);
    }
    const fieldMap = {
        employeeId: "employee_id",
        employeeName: "employee_name",
        employeeNumber: "employee_number",
        jobTitle: "job_title",
        appointmentType: "appointment_type",
        legalSection: "legal_section",
        department: "department",
        siteId: "site_id",
        siteName: "site_name",
        appointerName: "appointer_name",
        startDate: "start_date",
        endDate: "end_date",
        status: "status",
        signatureStatus: "signature_status",
        reportsTo: "reports_to",
        reportsToId: "reports_to_id",
        delegatedAuthorityScope: "delegated_authority_scope",
        hierarchyLevel: "hierarchy_level",
        documentBlobName: "document_blob_name",
        documentFileName: "document_file_name",
        documentSize: "document_size",
        documentMimeType: "document_mime_type",
        signatureData: "signature_data",
        signedAt: "signed_at",
    };
    const setClauses = [];
    const values = [];
    let index = 1;
    for (const [key, value] of Object.entries(updates)) {
        // signatureData / signedAt intentionally allow `null` (clearing a
        // signature to re-sign), so only skip truly unset (`undefined`) keys.
        if (value !== undefined && fieldMap[key]) {
            setClauses.push(`${fieldMap[key]} = $${index}`);
            values.push(value);
            index++;
        }
    }
    if (setClauses.length === 0) {
        throw new Error("No fields supplied for update.");
    }
    setClauses.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);
    const result = await db_1.default.query(`
    UPDATE legal_appointments
    SET ${setClauses.join(", ")}
    WHERE id = $${index}
    RETURNING id
    `, values);
    if (!result.rows[0])
        return undefined;
    return (0, exports.getLegalAppointmentById)(id);
};
exports.updateLegalAppointment = updateLegalAppointment;
const softDeleteLegalAppointment = async (id, userId) => {
    const r = await db_1.default.query(`UPDATE legal_appointments SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id, userId]);
    return r.rows[0];
};
exports.softDeleteLegalAppointment = softDeleteLegalAppointment;
const getArchivedLegalAppointments = async () => {
    const r = await db_1.default.query(`SELECT id, employee_name, employee_number, appointment_type, site_name, deleted_at
       FROM legal_appointments WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`);
    return r.rows;
};
exports.getArchivedLegalAppointments = getArchivedLegalAppointments;
const restoreLegalAppointment = async (id) => {
    const r = await db_1.default.query(`UPDATE legal_appointments SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`, [id]);
    return r.rows[0];
};
exports.restoreLegalAppointment = restoreLegalAppointment;
