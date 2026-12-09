import pool from "../config/db";
import { RiskAssessmentInput } from "../types";

/** siteId is the real site link; linkedSite is its display name. */
type WithSite = { siteId?: number | null };

export const createRiskAssessment = async (
  data: RiskAssessmentInput & WithSite,
) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const idResult = await client.query(
      `SELECT nextval('risk_assessments_id_seq') AS id`,
    );
    const newId = Number(idResult.rows[0].id);
    const referenceNo = `RA-${newId.toString().padStart(3, "0")}`;

    const result = await client.query(
      `
      INSERT INTO risk_assessments (
        id,
        reference_no,
        assessment_name,
        linked_site,
        linked_dept,
        revision,
        review_date,
        expiry_date,
        status,
        assigned_employees,
        signed_employees,
        sign_off_rate,
        category,
        company_name,
        task_description,
        assessors,
        assessment_date,
        before_controls,
        after_controls,
        site_id
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20
      )
      RETURNING *
      `,
      [
        newId,
        referenceNo,
        data.assessmentName || data.taskDescription || "Untitled assessment",
        data.linkedSite || "TBD",
        data.linkedDept || "TBD",
        data.revision || "v1.0",
        data.reviewDate || null,
        data.expiryDate || null,
        data.status || "draft",
        data.assignedEmployees ?? data.assessors.filter(Boolean).length,
        data.signedEmployees ?? 0,
        data.signOffRate ?? 0,
        data.category || "task-based",
        data.companyName ?? "",
        data.taskDescription ?? data.assessmentName ?? "",
        data.assessors ?? [],
        data.assessmentDate,
        data.beforeControls,
        data.afterControls ?? null,
        data.siteId ?? null,
      ],
    );

    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

/**
 * siteIds undefined  -> every assessment (RSS staff)
 * siteIds number[]   -> only those sites (clients)
 * Assessments in the recycle bin are never returned.
 */
export const getRiskAssessments = async (siteIds?: number[]) => {
  const result = siteIds
    ? await pool.query(
        `SELECT * FROM risk_assessments
          WHERE deleted_at IS NULL AND site_id = ANY($1::int[])
          ORDER BY saved_date DESC, id DESC`,
        [siteIds],
      )
    : await pool.query(
        `SELECT * FROM risk_assessments
          WHERE deleted_at IS NULL
          ORDER BY saved_date DESC, id DESC`,
      );
  return result.rows;
};

export const getRiskAssessmentById = async (id: number) => {
  const result = await pool.query(
    "SELECT * FROM risk_assessments WHERE id = $1 AND deleted_at IS NULL",
    [id],
  );
  return result.rows[0];
};

export const updateRiskAssessment = async (
  id: number,
  data: Partial<RiskAssessmentInput> &
    WithSite & {
      companyLogoBlobName?: string | null;
      companyLogoFileName?: string | null;
      companyLogoSize?: number | null;
      companyLogoMimeType?: string | null;
      pdfBlobName?: string | null;
      pdfFileName?: string | null;
      pdfSize?: number | null;
      pdfMimeType?: string | null;
    },
) => {
  const fieldMap: Record<string, string> = {
    assessmentName: "assessment_name",
    linkedSite: "linked_site",
    siteId: "site_id",
    linkedDept: "linked_dept",
    revision: "revision",
    reviewDate: "review_date",
    expiryDate: "expiry_date",
    status: "status",
    signOffRate: "sign_off_rate",
    assignedEmployees: "assigned_employees",
    signedEmployees: "signed_employees",
    category: "category",

    companyName: "company_name",
    taskDescription: "task_description",
    assessors: "assessors",
    assessmentDate: "assessment_date",

    beforeControls: "before_controls",
    afterControls: "after_controls",

    companyLogoBlobName: "company_logo_blob_name",
    companyLogoFileName: "company_logo_file_name",
    companyLogoSize: "company_logo_size",
    companyLogoMimeType: "company_logo_mime_type",

    pdfBlobName: "pdf_blob_name",
    pdfFileName: "pdf_file_name",
    pdfSize: "pdf_size",
    pdfMimeType: "pdf_mime_type",
  };

  const updates: string[] = ["updated_at = CURRENT_TIMESTAMP"];
  const values: any[] = [];
  let index = 1;

  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && fieldMap[key]) {
      updates.push(`${fieldMap[key]} = $${index}`);
      values.push(value);
      index++;
    }
  }

  if (updates.length === 1) {
    throw new Error("No fields supplied for update.");
  }

  values.push(id);

  const result = await pool.query(
    `
    UPDATE risk_assessments
    SET ${updates.join(", ")}
    WHERE id = $${index} AND deleted_at IS NULL
    RETURNING *;
    `,
    values,
  );

  return result.rows[0];
};

/**
 * Moves an assessment to the recycle bin. The row and its logo / PDF
 * files are all kept, so a restore brings back exactly what was deleted.
 */
export const softDeleteRiskAssessment = async (
  id: number,
  userId: number | null,
) => {
  const result = await pool.query(
    `
    UPDATE risk_assessments
       SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id
    `,
    [id, userId],
  );
  return result.rows[0] || null;
};

export const getArchivedRiskAssessments = async () => {
  const result = await pool.query(
    `
    SELECT id, reference_no, assessment_name, linked_site, saved_date, deleted_at
      FROM risk_assessments
     WHERE deleted_at IS NOT NULL
     ORDER BY deleted_at DESC
    `,
  );
  return result.rows;
};

export const restoreRiskAssessment = async (id: number) => {
  const result = await pool.query(
    `
    UPDATE risk_assessments
       SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
     WHERE id = $1 AND deleted_at IS NOT NULL
     RETURNING id
    `,
    [id],
  );
  return result.rows[0] || null;
};