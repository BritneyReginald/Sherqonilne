import pool from "../config/db";

export interface IncidentRecordInput {
  type: "incident" | "ncr" | "injury";
  employeeId?: number | null;

  division?: string | null;
  /** Display name. Kept in sync with siteId by the controller. */
  site?: string | null;
  /** The real link to the sites table; what clients are scoped on. */
  siteId?: number | null;
  /** Supervisor of the employee involved. Pulled from the employee
   *  on the form but freely editable, so it's stored on the record. */
  supervisor?: string | null;
  incidentDate?: string | null;
  incidentTime?: string | null;

  category?: string | null;
  title?: string;
  description?: string;

  status?: "Created" | "Under Investigation" | "Complete";

  injuryType?: "firstAid" | "hospital" | null;

  ncrType?: "Internal" | "External" | null;
  identifiedBy?: string | null;
  department?: string | null;

  bodyPart?: string | null;
  effect?: string | null;
  disablement?: string | null;
}

// Live-joins employees for current name/work ID/site, same approach
// as medical_records/appointments. LEFT JOIN because employee_id is
// nullable (an NCR is often raised without a specific employee).
// entry_count is a scalar subquery rather than a GROUP BY join so a
// record with zero first_aid_entries rows still returns 0, not a
// dropped row — it's cheap since first_aid_entries is tiny per record.
const SELECT_BASE = `
  SELECT
    r.id,
    r.type,
    r.employee_id,
    e.employee_number    AS employee_number,
    e.full_name           AS employee_name,
    e.site_location       AS employee_site_location,

    r.division,
    r.site,
    r.site_id,
    r.supervisor,
    r.incident_date,
    r.incident_time,

    r.category,
    r.title,
    r.description,
    r.status,

    r.injury_type,

    r.ncr_type,
    r.identified_by,
    r.department,

    r.body_part,
    r.effect,
    r.disablement,

    (
      SELECT COUNT(*)::int FROM first_aid_entries fa WHERE fa.record_id = r.id
    ) AS first_aid_entry_count,

    r.created_at,
    r.updated_at
  FROM incident_records r
  LEFT JOIN employees e ON e.id = r.employee_id
`;

const FIELD_MAP: Record<string, string> = {
  employeeId: "employee_id",
  division: "division",
  site: "site",
  siteId: "site_id",
  supervisor: "supervisor",
  incidentDate: "incident_date",
  incidentTime: "incident_time",
  category: "category",
  title: "title",
  description: "description",
  status: "status",
  injuryType: "injury_type",
  ncrType: "ncr_type",
  identifiedBy: "identified_by",
  department: "department",
  bodyPart: "body_part",
  effect: "effect",
  disablement: "disablement",
};

export async function createIncidentRecord(data: IncidentRecordInput) {
  const result = await pool.query(
    `
    INSERT INTO incident_records (
      type, employee_id, division, site, incident_date, incident_time,
      category, title, description, status, injury_type,
      ncr_type, identified_by, department,
      body_part, effect, disablement, site_id, supervisor
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
    RETURNING id
    `,
    [
      data.type,
      data.employeeId || null,
      data.division || null,
      data.site || null,
      data.incidentDate || null,
      data.incidentTime || null,
      data.category || null,
      data.title || "",
      data.description || "",
      data.status || "Created",
      data.injuryType || null,
      data.ncrType || null,
      data.identifiedBy || null,
      data.department || null,
      data.bodyPart || null,
      data.effect || null,
      data.disablement || null,
      data.siteId ?? null,
      data.supervisor || null,
    ],
  );

  return getIncidentRecordById(result.rows[0].id);
}

export async function getIncidentRecords(filters: {
  type?: string;
  status?: string;
  siteLocation?: string;
  /** undefined = all sites (staff); array = only these sites */
  siteIds?: number[];
}) {
  // Records in the recycle bin are never listed.
  const conditions: string[] = ["r.deleted_at IS NULL"];
  const values: any[] = [];

  if (filters.siteIds) {
    values.push(filters.siteIds);
    conditions.push(`r.site_id = ANY($${values.length}::int[])`);
  }

  if (filters.type && filters.type !== "all") {
    values.push(filters.type);
    conditions.push(`r.type = $${values.length}`);
  }

  if (filters.status && filters.status !== "all") {
    values.push(filters.status);
    conditions.push(`r.status = $${values.length}`);
  }

  if (filters.siteLocation && filters.siteLocation !== "All Sites") {
    values.push(filters.siteLocation);
    conditions.push(`r.site = $${values.length}`);
  }

  const result = await pool.query(
    `${SELECT_BASE} WHERE ${conditions.join(" AND ")} ORDER BY r.created_at DESC`,
    values,
  );

  return result.rows;
}

export async function getIncidentRecordById(id: number) {
  const result = await pool.query(
    `${SELECT_BASE} WHERE r.id = $1 AND r.deleted_at IS NULL`,
    [id],
  );
  return result.rows[0] || null;
}

export async function updateIncidentRecord(id: number, data: Partial<IncidentRecordInput>) {
  const fields: string[] = [];
  const values: any[] = [];

  for (const [key, column] of Object.entries(FIELD_MAP)) {
    if (data[key as keyof IncidentRecordInput] !== undefined) {
      values.push(data[key as keyof IncidentRecordInput]);
      fields.push(`${column} = $${values.length}`);
    }
  }

  if (fields.length === 0) {
    return getIncidentRecordById(id);
  }

  fields.push(`updated_at = CURRENT_TIMESTAMP`);
  values.push(id);

  await pool.query(
    `UPDATE incident_records SET ${fields.join(", ")}
      WHERE id = $${values.length} AND deleted_at IS NULL`,
    values,
  );

  return getIncidentRecordById(id);
}

export async function updateIncidentStatus(
  id: number,
  status: "Created" | "Under Investigation" | "Complete",
) {
  await pool.query(
    `UPDATE incident_records SET status = $1, updated_at = CURRENT_TIMESTAMP
      WHERE id = $2 AND deleted_at IS NULL`,
    [status, id],
  );

  return getIncidentRecordById(id);
}

/**
 * Moves an incident / NCR / injury record to the recycle bin. The row, its
 * investigation, first-aid entries and evidence files are all kept, so a
 * restore brings back the complete record.
 */
export async function softDeleteIncidentRecord(
  id: number,
  userId: number | null,
) {
  const result = await pool.query(
    `UPDATE incident_records
        SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id`,
    [id, userId],
  );
  return result.rows[0] || null;
}

export async function getArchivedIncidentRecords() {
  const result = await pool.query(
    `SELECT id, type, title, category, description, site, deleted_at
       FROM incident_records
      WHERE deleted_at IS NOT NULL
      ORDER BY deleted_at DESC`,
  );
  return result.rows;
}

export async function restoreIncidentRecord(id: number) {
  const result = await pool.query(
    `UPDATE incident_records
        SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NOT NULL
      RETURNING id`,
    [id],
  );
  return result.rows[0] || null;
}