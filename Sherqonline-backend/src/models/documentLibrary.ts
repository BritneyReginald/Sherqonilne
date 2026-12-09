import pool from "../config/db";

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

/**
 * Derived status. "Expiring" = 30 days or fewer remaining.
 * No expiry date = always valid.
 */
const STATUS_SQL = `
  CASE
    WHEN d.expiry_date IS NULL THEN 'valid'
    WHEN d.expiry_date < CURRENT_DATE THEN 'expired'
    WHEN d.expiry_date <= CURRENT_DATE + 30 THEN 'expiring'
    ELSE 'valid'
  END
`;

// Dates are cast to text so the JS driver never shifts them across timezones
const DOC_SELECT = `
  SELECT
    d.id,
    d.folder_id,
    d.name,
    d.current_version,
    d.updated_by_employee_id,
    d.updated_by_name,
    to_char(d.last_updated_date, 'YYYY-MM-DD') AS last_updated_date,
    to_char(d.expiry_date, 'YYYY-MM-DD') AS expiry_date,
    ${STATUS_SQL} AS status,
    v.file_name,
    v.file_size,
    v.file_mime_type
  FROM documents d
  JOIN document_versions v
    ON v.document_id = d.id AND v.version_number = d.current_version
`;

/* ----------------------------- FOLDERS ----------------------------- */

export const getFolders = async (siteIds?: number[]) => {
  const result = siteIds
    ? await pool.query(
        `SELECT id, name, parent_id, site_id
           FROM document_folders
          WHERE site_id = ANY($1::int[]) AND deleted_at IS NULL
          ORDER BY LOWER(name)`,
        [siteIds],
      )
    : await pool.query(
        `SELECT id, name, parent_id, site_id
           FROM document_folders
          WHERE deleted_at IS NULL
          ORDER BY LOWER(name)`,
      );
  return result.rows;
};

export const getFolderById = async (id: number) => {
  const result = await pool.query(
    `SELECT id, name, parent_id, site_id
       FROM document_folders
      WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  return result.rows[0];
};

export const createFolder = async (
  name: string,
  parentId: number | null,
  siteId: number | null,
) => {
  const result = await pool.query(
    `INSERT INTO document_folders (name, parent_id, site_id)
     VALUES ($1, $2, $3)
     RETURNING id, name, parent_id, site_id`,
    [name, parentId, siteId],
  );
  return result.rows[0];
};

/**
 * Moves a folder to the recycle bin. The folder, every subfolder inside it
 * and (because they live in those folders) every document are hidden, but
 * nothing is destroyed. Everything deleted together gets the same deleted_at
 * so a restore brings back exactly that set, and nothing that was deleted
 * separately earlier.
 *
 * Returns null if the folder doesn't exist or is already in the bin.
 */
export const deleteFolder = async (id: number, userId: number | null) => {
  const result = await pool.query(
    `
    WITH RECURSIVE sub AS (
      SELECT id FROM document_folders WHERE id = $1 AND deleted_at IS NULL
      UNION ALL
      SELECT f.id
      FROM document_folders f
      JOIN sub ON f.parent_id = sub.id
      WHERE f.deleted_at IS NULL
    )
    UPDATE document_folders
       SET deleted_at = NOW(), deleted_by = $2
     WHERE id IN (SELECT id FROM sub)
     RETURNING id
    `,
    [id, userId],
  );
  return result.rows.length > 0 ? { id } : null;
};

/**
 * Folders in the recycle bin. Only the folder that was actually deleted is
 * listed; the subfolders that went with it are counted, not listed.
 */
export const getDeletedFolders = async () => {
  const result = await pool.query(`
    WITH RECURSIVE paths AS (
      SELECT id, name::text AS path
      FROM document_folders
      WHERE parent_id IS NULL
      UNION ALL
      SELECT f.id, paths.path || ' / ' || f.name
      FROM document_folders f
      JOIN paths ON f.parent_id = paths.id
    ),
    roots AS (
      SELECT f.id, f.name, f.parent_id, f.site_id, f.deleted_at
      FROM document_folders f
      LEFT JOIN document_folders p ON p.id = f.parent_id
      WHERE f.deleted_at IS NOT NULL
        AND p.deleted_at IS DISTINCT FROM f.deleted_at
    ),
    subtree AS (
      SELECT r.id AS root_id, r.id, r.deleted_at FROM roots r
      UNION ALL
      SELECT s.root_id, f.id, s.deleted_at
      FROM document_folders f
      JOIN subtree s ON f.parent_id = s.id
      WHERE f.deleted_at = s.deleted_at
    )
    SELECT
      r.id,
      r.name,
      r.site_id,
      r.deleted_at,
      pp.path AS parent_path,
      ((SELECT COUNT(*) FROM subtree s WHERE s.root_id = r.id) - 1)::int
        AS subfolder_count,
      (SELECT COUNT(*)
         FROM documents d
         JOIN subtree s ON s.id = d.folder_id
        WHERE s.root_id = r.id AND d.is_archived = FALSE)::int
        AS document_count
    FROM roots r
    LEFT JOIN paths pp ON pp.id = r.parent_id
    ORDER BY r.deleted_at DESC
  `);
  return result.rows;
};

/**
 * Restores a folder from the recycle bin, together with the subfolders that
 * were deleted with it. Refused (409) if its parent folder is still in the bin.
 * A duplicate sibling name surfaces as error code 23505.
 * Returns null if the folder isn't in the bin.
 */
export const restoreFolder = async (id: number) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT id, parent_id
         FROM document_folders
        WHERE id = $1 AND deleted_at IS NOT NULL
        FOR UPDATE`,
      [id],
    );
    const folder = found.rows[0];
    if (!folder) {
      await client.query("ROLLBACK");
      return null;
    }

    if (folder.parent_id) {
      const parent = await client.query(
        `SELECT deleted_at FROM document_folders WHERE id = $1`,
        [folder.parent_id],
      );
      if (parent.rows[0]?.deleted_at) {
        throw httpError(
          409,
          "Its parent folder is also in the recycle bin. Restore the parent folder first.",
        );
      }
    }

    await client.query(
      `
      WITH RECURSIVE sub AS (
        SELECT id, deleted_at FROM document_folders WHERE id = $1
        UNION ALL
        SELECT f.id, s.deleted_at
        FROM document_folders f
        JOIN sub s ON f.parent_id = s.id
        WHERE f.deleted_at = s.deleted_at
      )
      UPDATE document_folders
         SET deleted_at = NULL, deleted_by = NULL
       WHERE id IN (SELECT id FROM sub)
      `,
      [id],
    );

    await client.query("COMMIT");
    return { id };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export interface FolderChanges {
  name?: string;
  /** undefined = leave where it is, null = move to top level */
  parentId?: number | null;
}

/**
 * Rename and/or move a folder.
 *
 * Moving is refused when it would:
 *  - put a folder inside itself or one of its own subfolders (a loop)
 *  - cross sites (a folder and all its subfolders belong to one site)
 *
 * Duplicate sibling names are caught by the unique index
 * (uniq_document_folder_name_site) and surface as error code 23505.
 *
 * Returns null if the folder does not exist.
 */
export const updateFolder = async (id: number, changes: FolderChanges) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const current = await client.query(
      `SELECT id, name, parent_id, site_id
         FROM document_folders
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [id],
    );
    const folder = current.rows[0];
    if (!folder) {
      await client.query("ROLLBACK");
      return null;
    }

    let parentId: number | null = folder.parent_id;

    if (changes.parentId !== undefined) {
      if (changes.parentId !== null) {
        if (changes.parentId === id) {
          throw httpError(400, "A folder can't be moved into itself");
        }

        const parentRes = await client.query(
          `SELECT id, site_id FROM document_folders
            WHERE id = $1 AND deleted_at IS NULL`,
          [changes.parentId],
        );
        const parent = parentRes.rows[0];
        if (!parent) throw httpError(404, "Destination folder not found");

        // Is the destination inside the folder being moved?
        const loop = await client.query(
          `
          WITH RECURSIVE sub AS (
            SELECT id FROM document_folders WHERE id = $1
            UNION ALL
            SELECT f.id FROM document_folders f JOIN sub ON f.parent_id = sub.id
          )
          SELECT 1 FROM sub WHERE id = $2
          `,
          [id, changes.parentId],
        );
        if (loop.rows.length > 0) {
          throw httpError(
            400,
            "A folder can't be moved into one of its own subfolders",
          );
        }

        if ((parent.site_id ?? null) !== (folder.site_id ?? null)) {
          throw httpError(400, "Folders can only be moved within the same site");
        }
      }
      parentId = changes.parentId;
    }

    const name = changes.name ?? folder.name;

    const updated = await client.query(
      `UPDATE document_folders
          SET name = $2, parent_id = $3
        WHERE id = $1
        RETURNING id, name, parent_id, site_id`,
      [id, name, parentId],
    );

    await client.query("COMMIT");
    return updated.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

/**
 * Every folder under (and including) rootId, with its path relative to
 * the root folder, plus every non-archived document's CURRENT file in it.
 * Folders with no documents still come back (one row, null file) so empty
 * folders survive in the ZIP.
 */
export const getFolderTreeForZip = async (rootId: number) => {
  const result = await pool.query(
    `
    WITH RECURSIVE tree AS (
      SELECT id, name, name::text AS path
      FROM document_folders
      WHERE id = $1 AND deleted_at IS NULL
      UNION ALL
      SELECT f.id, f.name, tree.path || '/' || f.name
      FROM document_folders f
      JOIN tree ON f.parent_id = tree.id
      WHERE f.deleted_at IS NULL
    )
    SELECT t.path, v.file_blob_name, v.file_name
    FROM tree t
    LEFT JOIN documents d
      ON d.folder_id = t.id AND d.is_archived = FALSE
    LEFT JOIN document_versions v
      ON v.document_id = d.id AND v.version_number = d.current_version
    ORDER BY t.path, v.file_name
    `,
    [rootId],
  );
  return result.rows;
};

/* ---------------------------- DOCUMENTS ---------------------------- */

export const getDocumentsByFolder = async (folderId: number) => {
  const result = await pool.query(
    `${DOC_SELECT}
     WHERE d.folder_id = $1 AND d.is_archived = FALSE
     ORDER BY LOWER(d.name)`,
    [folderId],
  );
  return result.rows;
};

export const getDocumentById = async (id: number) => {
  const result = await pool.query(`${DOC_SELECT} WHERE d.id = $1`, [id]);
  return result.rows[0];
};

export const getEmployeeName = async (
  employeeId: number,
): Promise<string | null> => {
  const result = await pool.query(
    `SELECT full_name FROM employees WHERE id = $1`,
    [employeeId],
  );
  return result.rows[0]?.full_name ?? null;
};

export interface DocumentDetailChanges {
  name?: string;
  /** undefined = leave alone, null = clear the expiry date */
  expiryDate?: string | null;
  /** last_updated_date is required in the DB, so it can be changed but not cleared */
  lastUpdatedDate?: string;
}

/**
 * Edits a document's details (name, expiry date, last updated date)
 * without uploading a new file. Version history is left untouched.
 * Returns null if the document does not exist or is archived.
 */
export const updateDocumentDetails = async (
  id: number,
  changes: DocumentDetailChanges,
) => {
  const sets: string[] = [];
  const values: any[] = [id];

  if (changes.name !== undefined) {
    values.push(changes.name);
    sets.push(`name = $${values.length}`);
  }
  if (changes.expiryDate !== undefined) {
    values.push(changes.expiryDate);
    sets.push(`expiry_date = $${values.length}`);
  }
  if (changes.lastUpdatedDate !== undefined) {
    values.push(changes.lastUpdatedDate);
    sets.push(`last_updated_date = $${values.length}`);
  }

  if (sets.length === 0) return getDocumentById(id);

  sets.push(`updated_at = CURRENT_TIMESTAMP`);

  const result = await pool.query(
    `UPDATE documents
        SET ${sets.join(", ")}
      WHERE id = $1 AND is_archived = FALSE
      RETURNING id`,
    values,
  );
  if (!result.rows[0]) return null;

  return getDocumentById(id);
};

interface NewDocumentInput {
  folderId: number;
  name: string;
  updatedById: number;
  updatedByName: string;
  updatedDate: string; // YYYY-MM-DD
  expiryDate: string | null;
  changeSummary: string | null;
  blob: {
    blobName: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
  };
}

export const createDocument = async (input: NewDocumentInput) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const doc = await client.query(
      `INSERT INTO documents
         (folder_id, name, current_version, updated_by_employee_id,
          updated_by_name, last_updated_date, expiry_date)
       VALUES ($1, $2, 1, $3, $4, $5, $6)
       RETURNING id`,
      [
        input.folderId,
        input.name,
        input.updatedById,
        input.updatedByName,
        input.updatedDate,
        input.expiryDate,
      ],
    );

    const docId = doc.rows[0].id;

    await client.query(
      `INSERT INTO document_versions
         (document_id, version_number, file_blob_name, file_name, file_size,
          file_mime_type, updated_by_employee_id, updated_by_name,
          updated_date, change_summary)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        docId,
        input.blob.blobName,
        input.blob.fileName,
        input.blob.fileSize,
        input.blob.mimeType,
        input.updatedById,
        input.updatedByName,
        input.updatedDate,
        input.changeSummary,
      ],
    );

    await client.query("COMMIT");
    return docId as number;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

interface NewVersionInput {
  documentId: number;
  updatedById: number;
  updatedByName: string;
  updatedDate: string;
  expiryDate: string | null;
  changeSummary: string | null;
  blob: {
    blobName: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
  };
}

export const addDocumentVersion = async (input: NewVersionInput) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const updated = await client.query(
      `UPDATE documents
       SET current_version = current_version + 1,
           updated_by_employee_id = $2,
           updated_by_name = $3,
           last_updated_date = $4,
           expiry_date = $5,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND is_archived = FALSE
       RETURNING current_version`,
      [
        input.documentId,
        input.updatedById,
        input.updatedByName,
        input.updatedDate,
        input.expiryDate,
      ],
    );

    if (updated.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    await client.query(
      `INSERT INTO document_versions
         (document_id, version_number, file_blob_name, file_name, file_size,
          file_mime_type, updated_by_employee_id, updated_by_name,
          updated_date, change_summary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        input.documentId,
        updated.rows[0].current_version,
        input.blob.blobName,
        input.blob.fileName,
        input.blob.fileSize,
        input.blob.mimeType,
        input.updatedById,
        input.updatedByName,
        input.updatedDate,
        input.changeSummary,
      ],
    );

    await client.query("COMMIT");
    return input.documentId;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export const getDocumentVersions = async (documentId: number) => {
  const result = await pool.query(
    `SELECT id, version_number, file_name, file_size, file_mime_type,
            updated_by_name,
            to_char(updated_date, 'YYYY-MM-DD') AS updated_date,
            change_summary, created_at
     FROM document_versions
     WHERE document_id = $1
     ORDER BY version_number DESC`,
    [documentId],
  );
  return result.rows;
};

/** Blob info for a specific version, or the current one if versionId is omitted. */
export const getVersionFile = async (
  documentId: number,
  versionId?: number,
) => {
  const result = versionId
    ? await pool.query(
        `SELECT file_blob_name, file_name FROM document_versions
         WHERE document_id = $1 AND id = $2`,
        [documentId, versionId],
      )
    : await pool.query(
        `SELECT v.file_blob_name, v.file_name
         FROM documents d
         JOIN document_versions v
           ON v.document_id = d.id AND v.version_number = d.current_version
         WHERE d.id = $1`,
        [documentId],
      );
  return result.rows[0];
};

/** Soft delete: the row and every version/blob stay for audit purposes. */
export const archiveDocument = async (id: number) => {
  const result = await pool.query(
    `UPDATE documents
     SET is_archived = TRUE, archived_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND is_archived = FALSE
     RETURNING id`,
    [id],
  );
  return result.rows[0];
};

/** Archived documents with their full folder path, newest first. */
export const getArchivedDocuments = async () => {
  const result = await pool.query(`
    WITH RECURSIVE paths AS (
      SELECT id, name::text AS path
      FROM document_folders
      WHERE parent_id IS NULL
      UNION ALL
      SELECT f.id, paths.path || ' / ' || f.name
      FROM document_folders f
      JOIN paths ON f.parent_id = paths.id
    )
    SELECT
      d.id,
      d.folder_id,
      d.name,
      d.current_version,
      d.updated_by_name,
      to_char(d.expiry_date, 'YYYY-MM-DD') AS expiry_date,
      d.archived_at,
      p.path AS folder_path,
      v.file_name,
      v.file_size,
      v.file_mime_type
    FROM documents d
    JOIN document_versions v
      ON v.document_id = d.id AND v.version_number = d.current_version
    LEFT JOIN paths p ON p.id = d.folder_id
    WHERE d.is_archived = TRUE
    ORDER BY d.archived_at DESC
  `);
  return result.rows;
};

export const restoreDocument = async (id: number) => {
  // A document can't come back into a folder that is itself in the bin.
  const folder = await pool.query(
    `SELECT f.deleted_at
       FROM documents d
       JOIN document_folders f ON f.id = d.folder_id
      WHERE d.id = $1 AND d.is_archived = TRUE`,
    [id],
  );
  if (folder.rows[0]?.deleted_at) {
    throw httpError(
      409,
      "Its folder is in the recycle bin. Restore the folder first.",
    );
  }

  const result = await pool.query(
    `UPDATE documents
     SET is_archived = FALSE, archived_at = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND is_archived = TRUE
     RETURNING id`,
    [id],
  );
  return result.rows[0];
};