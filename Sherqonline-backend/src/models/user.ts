// models/user.ts
import pool from "../config/db";

export type UserRole = "rss_staff" | "client" | "inspector" | "first_aider";
export type UserStatus = "invited" | "active" | "disabled";

export interface User {
  id: number;
  email: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  must_change_password: boolean;
  created_by: number | null;
  last_login_at: Date | null;
  created_at: Date;
}

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

// --- Core lookups ---

// Used by the staff / inspector / first-aider logins — role is baked into the
// query, so a credential can't authenticate on another role's endpoint even
// if the password happened to match some other row.
export async function findUserByEmailAndRole(
  email: string,
  role: UserRole,
): Promise<User | null> {
  const result = await pool.query(
    `SELECT * FROM users WHERE email = $1 AND role = $2`,
    [email, role],
  );
  return result.rows[0] ?? null;
}

/**
 * Every account that could be the one logging in with this identifier.
 *
 * Several client logins (one per site) can share the same email, so a
 * client login can match more than one row. The caller checks the password
 * against each candidate to find which site the person is signing in to.
 * Client accounts that aren't linked to a site are ignored.
 */
export async function findUsersByEmailAndRole(
  email: string,
  role: UserRole,
): Promise<User[]> {
  if (role === "client") {
    const result = await pool.query(
      `
      SELECT u.*
      FROM users u
      JOIN client_users cu ON cu.user_id = u.id
      WHERE LOWER(u.email) = LOWER($1)
        AND u.role = 'client'
      ORDER BY u.id
      `,
      [email],
    );
    return result.rows;
  }

  const result = await pool.query(
    `SELECT * FROM users WHERE email = $1 AND role = $2`,
    [email, role],
  );
  return result.rows;
}

export async function findUserById(id: number): Promise<User | null> {
  const result = await pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

/**
 * Password hashes of the client logins that already use this email.
 * Used when issuing a new login so two logins with the same email never
 * end up with the same password (the password is what tells them apart).
 */
export async function getClientPasswordHashesByEmail(
  email: string,
  excludeUserId?: number,
): Promise<string[]> {
  const result = await pool.query(
    `SELECT password_hash FROM users
      WHERE LOWER(email) = LOWER($1)
        AND role = 'client'
        AND ($2::int IS NULL OR id <> $2)`,
    [email, excludeUserId ?? null],
  );
  return result.rows.map((r) => r.password_hash);
}

// --- Creation (RSS-only actions) ---

export async function createUser(
  email: string,
  passwordHash: string,
  role: UserRole,
  createdBy: number,
): Promise<User> {
  const normalizedEmail = email.trim().toLowerCase();

  if (role === "client") {
    /*
     * Client logins may share an email: the same person or company can
     * have a separate portal for each site. The only thing we refuse is
     * an email that already belongs to a staff / inspector / first-aider
     * account.
     */
    const conflict = await pool.query(
      `SELECT 1 FROM users
        WHERE LOWER(email) = LOWER($1) AND role <> 'client'
        LIMIT 1`,
      [normalizedEmail],
    );

    if (conflict.rows.length > 0) {
      throw httpError(
        409,
        `The email ${normalizedEmail} already belongs to a staff account.`,
      );
    }
  } else {
    /*
     * Every other role must stay unique.
     */
    const existing = await pool.query(
      `SELECT 1 FROM users WHERE email = $1 LIMIT 1`,
      [normalizedEmail],
    );

    if (existing.rows.length > 0) {
      throw httpError(
        409,
        `A user with email ${normalizedEmail} already exists.`,
      );
    }
  }

  const result = await pool.query(
    `
    INSERT INTO users (
      email,
      password_hash,
      role,
      status,
      created_by
    )
    VALUES ($1, $2, $3, 'invited', $4)
    RETURNING *
    `,
    [normalizedEmail, passwordHash, role, createdBy],
  );

  return result.rows[0];
}

export async function linkClientToSite(
  userId: number,
  siteId: number,
): Promise<void> {
  await pool.query(
    `INSERT INTO client_users (user_id, site_id) VALUES ($1, $2)`,
    [userId, siteId],
  );
}

export async function assignInspectorToSites(
  userId: number,
  siteIds: number[],
): Promise<void> {
  if (siteIds.length === 0) return;
  const values = siteIds.map((_, i) => `($1, $${i + 2})`).join(", ");
  await pool.query(
    `INSERT INTO inspector_assignments (user_id, site_id)
     VALUES ${values}
     ON CONFLICT (user_id, site_id) DO NOTHING`,
    [userId, ...siteIds],
  );
}

// --- Scoping lookups (used by auth middleware on every request) ---

export async function getClientSiteId(userId: number): Promise<number | null> {
  const result = await pool.query(
    `SELECT site_id FROM client_users WHERE user_id = $1`,
    [userId],
  );

  return result.rows[0]?.site_id ?? null;
}

export async function getInspectorSiteIds(userId: number): Promise<number[]> {
  const result = await pool.query(
    `SELECT site_id FROM inspector_assignments WHERE user_id = $1`,
    [userId],
  );
  return result.rows.map((r) => r.site_id);
}

// --- Login bookkeeping ---

export async function markUserActiveAndLogin(userId: number): Promise<void> {
  await pool.query(
    `UPDATE users SET status = 'active', last_login_at = NOW() WHERE id = $1`,
    [userId],
  );
}

export async function updateLastLogin(userId: number): Promise<void> {
  await pool.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [
    userId,
  ]);
}

// --- Credential issuance logging ---

export async function logCredentialIssuance(
  userId: number,
  issuedBy: number,
  deliveryMethod: string = "email",
  deliveryStatus: string = "sent",
  notes?: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO credential_issuance_log (user_id, issued_by, delivery_method, delivery_status, notes)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, issuedBy, deliveryMethod, deliveryStatus, notes ?? null],
  );
}

export async function replaceInspectorSites(userId: number, siteIds: number[]) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Remove existing assignments
    await client.query(
      `DELETE FROM inspector_assignments
        WHERE user_id = $1`,
      [userId],
    );

    // Add the new assignments
    for (const siteId of siteIds) {
      await client.query(
        `INSERT INTO inspector_assignments
   (user_id, site_id)
   VALUES ($1, $2)
   ON CONFLICT (user_id, site_id) DO NOTHING`,
        [userId, siteId],
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getClientCompany(userId: number) {
  const result = await pool.query(
    `
    SELECT
      s.id,
      s.name,
      s.logo,
      s.email,
      s.contact_person,
      s.contact_number
    FROM client_users cu
    INNER JOIN sites s
      ON s.id = cu.site_id
    WHERE cu.user_id = $1
    `,
    [userId],
  );

  return result.rows[0] ?? null;
}

export async function getFirstAiderSiteIds(userId: number): Promise<number[]> {
  const result = await pool.query(
    `SELECT site_id FROM first_aider_assignments WHERE user_id = $1`,
    [userId],
  );
  return result.rows.map((r) => r.site_id);
}

export async function replaceFirstAiderSites(
  userId: number,
  siteIds: number[],
) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      `DELETE FROM first_aider_assignments WHERE user_id = $1`,
      [userId],
    );

    for (const siteId of siteIds) {
      await client.query(
        `INSERT INTO first_aider_assignments (user_id, site_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, site_id) DO NOTHING`,
        [userId, siteId],
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
