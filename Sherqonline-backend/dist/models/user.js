"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.findUserByEmailAndRole = findUserByEmailAndRole;
exports.findUsersByEmailAndRole = findUsersByEmailAndRole;
exports.findUserById = findUserById;
exports.getClientPasswordHashesByEmail = getClientPasswordHashesByEmail;
exports.createUser = createUser;
exports.linkClientToSite = linkClientToSite;
exports.assignInspectorToSites = assignInspectorToSites;
exports.getClientSiteId = getClientSiteId;
exports.getInspectorSiteIds = getInspectorSiteIds;
exports.markUserActiveAndLogin = markUserActiveAndLogin;
exports.updateLastLogin = updateLastLogin;
exports.logCredentialIssuance = logCredentialIssuance;
exports.replaceInspectorSites = replaceInspectorSites;
exports.getClientCompany = getClientCompany;
exports.getFirstAiderSiteIds = getFirstAiderSiteIds;
exports.replaceFirstAiderSites = replaceFirstAiderSites;
// models/user.ts
const db_1 = __importDefault(require("../config/db"));
const httpError = (status, message) => Object.assign(new Error(message), { status });
// --- Core lookups ---
// Used by the staff / inspector / first-aider logins — role is baked into the
// query, so a credential can't authenticate on another role's endpoint even
// if the password happened to match some other row.
async function findUserByEmailAndRole(email, role) {
    const result = await db_1.default.query(`SELECT * FROM users WHERE email = $1 AND role = $2`, [email, role]);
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
async function findUsersByEmailAndRole(email, role) {
    if (role === "client") {
        const result = await db_1.default.query(`
      SELECT u.*
      FROM users u
      JOIN client_users cu ON cu.user_id = u.id
      WHERE LOWER(u.email) = LOWER($1)
        AND u.role = 'client'
      ORDER BY u.id
      `, [email]);
        return result.rows;
    }
    const result = await db_1.default.query(`SELECT * FROM users WHERE email = $1 AND role = $2`, [email, role]);
    return result.rows;
}
async function findUserById(id) {
    const result = await db_1.default.query(`SELECT * FROM users WHERE id = $1`, [id]);
    return result.rows[0] ?? null;
}
/**
 * Password hashes of the client logins that already use this email.
 * Used when issuing a new login so two logins with the same email never
 * end up with the same password (the password is what tells them apart).
 */
async function getClientPasswordHashesByEmail(email, excludeUserId) {
    const result = await db_1.default.query(`SELECT password_hash FROM users
      WHERE LOWER(email) = LOWER($1)
        AND role = 'client'
        AND ($2::int IS NULL OR id <> $2)`, [email, excludeUserId ?? null]);
    return result.rows.map((r) => r.password_hash);
}
// --- Creation (RSS-only actions) ---
async function createUser(email, passwordHash, role, createdBy) {
    const normalizedEmail = email.trim().toLowerCase();
    if (role === "client") {
        /*
         * Client logins may share an email: the same person or company can
         * have a separate portal for each site. The only thing we refuse is
         * an email that already belongs to a staff / inspector / first-aider
         * account.
         */
        const conflict = await db_1.default.query(`SELECT 1 FROM users
        WHERE LOWER(email) = LOWER($1) AND role <> 'client'
        LIMIT 1`, [normalizedEmail]);
        if (conflict.rows.length > 0) {
            throw httpError(409, `The email ${normalizedEmail} already belongs to a staff account.`);
        }
    }
    else {
        /*
         * Every other role must stay unique.
         */
        const existing = await db_1.default.query(`SELECT 1 FROM users WHERE email = $1 LIMIT 1`, [normalizedEmail]);
        if (existing.rows.length > 0) {
            throw httpError(409, `A user with email ${normalizedEmail} already exists.`);
        }
    }
    const result = await db_1.default.query(`
    INSERT INTO users (
      email,
      password_hash,
      role,
      status,
      created_by
    )
    VALUES ($1, $2, $3, 'invited', $4)
    RETURNING *
    `, [normalizedEmail, passwordHash, role, createdBy]);
    return result.rows[0];
}
async function linkClientToSite(userId, siteId) {
    await db_1.default.query(`INSERT INTO client_users (user_id, site_id) VALUES ($1, $2)`, [userId, siteId]);
}
async function assignInspectorToSites(userId, siteIds) {
    if (siteIds.length === 0)
        return;
    const values = siteIds.map((_, i) => `($1, $${i + 2})`).join(", ");
    await db_1.default.query(`INSERT INTO inspector_assignments (user_id, site_id)
     VALUES ${values}
     ON CONFLICT (user_id, site_id) DO NOTHING`, [userId, ...siteIds]);
}
// --- Scoping lookups (used by auth middleware on every request) ---
async function getClientSiteId(userId) {
    const result = await db_1.default.query(`SELECT site_id FROM client_users WHERE user_id = $1`, [userId]);
    return result.rows[0]?.site_id ?? null;
}
async function getInspectorSiteIds(userId) {
    const result = await db_1.default.query(`SELECT site_id FROM inspector_assignments WHERE user_id = $1`, [userId]);
    return result.rows.map((r) => r.site_id);
}
// --- Login bookkeeping ---
async function markUserActiveAndLogin(userId) {
    await db_1.default.query(`UPDATE users SET status = 'active', last_login_at = NOW() WHERE id = $1`, [userId]);
}
async function updateLastLogin(userId) {
    await db_1.default.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [
        userId,
    ]);
}
// --- Credential issuance logging ---
async function logCredentialIssuance(userId, issuedBy, deliveryMethod = "email", deliveryStatus = "sent", notes) {
    await db_1.default.query(`INSERT INTO credential_issuance_log (user_id, issued_by, delivery_method, delivery_status, notes)
     VALUES ($1, $2, $3, $4, $5)`, [userId, issuedBy, deliveryMethod, deliveryStatus, notes ?? null]);
}
async function replaceInspectorSites(userId, siteIds) {
    const client = await db_1.default.connect();
    try {
        await client.query("BEGIN");
        // Remove existing assignments
        await client.query(`DELETE FROM inspector_assignments
        WHERE user_id = $1`, [userId]);
        // Add the new assignments
        for (const siteId of siteIds) {
            await client.query(`INSERT INTO inspector_assignments
   (user_id, site_id)
   VALUES ($1, $2)
   ON CONFLICT (user_id, site_id) DO NOTHING`, [userId, siteId]);
        }
        await client.query("COMMIT");
    }
    catch (err) {
        await client.query("ROLLBACK");
        throw err;
    }
    finally {
        client.release();
    }
}
async function getClientCompany(userId) {
    const result = await db_1.default.query(`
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
    `, [userId]);
    return result.rows[0] ?? null;
}
async function getFirstAiderSiteIds(userId) {
    const result = await db_1.default.query(`SELECT site_id FROM first_aider_assignments WHERE user_id = $1`, [userId]);
    return result.rows.map((r) => r.site_id);
}
async function replaceFirstAiderSites(userId, siteIds) {
    const client = await db_1.default.connect();
    try {
        await client.query("BEGIN");
        await client.query(`DELETE FROM first_aider_assignments WHERE user_id = $1`, [userId]);
        for (const siteId of siteIds) {
            await client.query(`INSERT INTO first_aider_assignments (user_id, site_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, site_id) DO NOTHING`, [userId, siteId]);
        }
        await client.query("COMMIT");
    }
    catch (err) {
        await client.query("ROLLBACK");
        throw err;
    }
    finally {
        client.release();
    }
}
