const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const currentAssignment = `
    JOIN assignments current_assignment
      ON current_assignment.complaint_id = c.complaint_id
     AND current_assignment.assignment_id = (
        SELECT MAX(latest_assignment.assignment_id)
        FROM assignments latest_assignment
        WHERE latest_assignment.complaint_id = c.complaint_id
     )`;

async function getStaffProfile(db, userId) {
    const [[users], [departments]] = await Promise.all([
        db.query("SELECT user_id, full_name, email, phone, role FROM users WHERE user_id = ? AND role = 'STAFF'", [userId]),
        db.query(`SELECT DISTINCT d.department_name
                  FROM assignments a
                  JOIN departments d ON d.department_id = a.department_id
                  WHERE a.assigned_to = ?
                    AND a.assignment_id = (SELECT MAX(a2.assignment_id) FROM assignments a2 WHERE a2.complaint_id = a.complaint_id)
                  ORDER BY d.department_name`, [userId])
    ]);
    if (!users.length) return null;
    return { ...users[0], departments: departments.map(row => row.department_name) };
}

async function listAssignedComplaints(db, userId) {
    const [rows] = await db.query(`
        SELECT c.complaint_id, c.title, c.description, c.status, c.created_at,
               c.latitude, c.longitude, c.location_address,
               c.image_path AS source_photo_path, cat.category_name,
               a.area_name, a.city, a.district, a.state, d.department_name,
               current_assignment.assigned_at
        FROM complaints c
        ${currentAssignment}
        JOIN categories cat ON cat.category_id = c.category_id
        JOIN areas a ON a.area_id = c.area_id
        JOIN departments d ON d.department_id = current_assignment.department_id
        WHERE current_assignment.assigned_to = ?
        ORDER BY current_assignment.assigned_at DESC, c.complaint_id DESC`, [userId]);
    return rows.map(({ source_photo_path, ...row }) => ({ ...row, has_source_photo: Boolean(source_photo_path) }));
}

async function getAssignedComplaint(db, complaintId, userId) {
    const [rows] = await db.query(`
        SELECT c.complaint_id, c.title, c.description, c.status, c.created_at,
               c.latitude, c.longitude, c.location_address,
               c.image_path AS source_photo_path, cat.category_name,
               a.area_name, a.city, a.district, a.state, d.department_name,
               current_assignment.assigned_at, citizen.full_name AS citizen_name
        FROM complaints c
        ${currentAssignment}
        JOIN categories cat ON cat.category_id = c.category_id
        JOIN areas a ON a.area_id = c.area_id
        JOIN departments d ON d.department_id = current_assignment.department_id
        JOIN users citizen ON citizen.user_id = c.user_id
        WHERE c.complaint_id = ? AND current_assignment.assigned_to = ?
        LIMIT 1`, [complaintId, userId]);
    if (!rows.length) return null;

    const [[history], [photos]] = await Promise.all([
        db.query(`SELECT h.previous_status, h.new_status, h.remarks, h.updated_by,
                         h.event_timestamp AS timestamp, actor.full_name AS updated_by_name,
                         actor.role AS updated_by_role
                  FROM status_history h
                  LEFT JOIN users actor ON actor.user_id = h.updated_by
                  WHERE h.complaint_id = ?
                  ORDER BY h.event_timestamp ASC`, [complaintId]),
        db.query("SELECT photo_id, photo_type, uploaded_by, uploaded_at FROM complaint_photos WHERE complaint_id = ? ORDER BY uploaded_at ASC, photo_id ASC", [complaintId])
    ]);
    const { source_photo_path, ...complaint } = rows[0];
    return {
        ...complaint,
        has_source_photo: Boolean(source_photo_path) && !photos.some(photo => photo.photo_type === "CITIZEN"),
        citizen_photos: photos.filter(photo => photo.photo_type === "CITIZEN"),
        completion_photos: photos.filter(photo => photo.photo_type === "COMPLETION"),
        history
    };
}

async function saveCompletionPhotos(db, { complaintId, staffId, photos, uploadsRoot }) {
    if (!Array.isArray(photos) || photos.length < 1 || photos.length > 4) return { error: "invalid_photo_count" };
    const connection = await db.getConnection();
    const savedPaths = [];
    try {
        await connection.beginTransaction();
        const [assigned] = await connection.execute(`
            SELECT c.status
            FROM complaints c
            ${currentAssignment}
            WHERE c.complaint_id = ? AND current_assignment.assigned_to = ?
            FOR UPDATE`, [complaintId, staffId]);
        if (!assigned.length) {
            await connection.rollback();
            return { error: "not_assigned" };
        }
        if (assigned[0].status !== "IN PROGRESS") {
            await connection.rollback();
            return { error: "invalid_status", currentStatus: assigned[0].status };
        }

        const directory = path.join(uploadsRoot, "completion", String(complaintId));
        await fs.mkdir(directory, { recursive: true });
        const ids = [];
        for (const photo of photos) {
            const filename = `${crypto.randomUUID()}.${photo.extension}`;
            const absolutePath = path.join(directory, filename);
            await fs.writeFile(absolutePath, photo.buffer, { flag: "wx", mode: 0o600 });
            const relativePath = path.posix.join("completion", String(complaintId), filename);
            savedPaths.push(absolutePath);
            const [result] = await connection.execute(
                "INSERT INTO complaint_photos (complaint_id, uploaded_by, photo_type, file_path) VALUES (?, ?, 'COMPLETION', ?)",
                [complaintId, staffId, relativePath]
            );
            ids.push(result.insertId);
        }
        await connection.commit();
        return { photoIds: ids };
    } catch (error) {
        await connection.rollback().catch(() => {});
        await Promise.all(savedPaths.map(file => fs.unlink(file).catch(() => {})));
        throw error;
    } finally {
        connection.release();
    }
}

async function getCompletionPhotoPath(db, { complaintId, photoId, staffId, uploadsRoot }) {
    const [rows] = await db.query(`
        SELECT p.file_path
        FROM complaint_photos p
        JOIN complaints c ON c.complaint_id = p.complaint_id
        ${currentAssignment}
        WHERE p.photo_id = ? AND p.photo_type = 'COMPLETION' AND c.complaint_id = ? AND current_assignment.assigned_to = ?
        LIMIT 1`, [photoId, complaintId, staffId]);
    if (!rows.length) return null;
    return safePhotoPath(uploadsRoot, complaintId, { ...rows[0], photo_type: "COMPLETION" });
}

async function getAssignedPhotoPath(db, { complaintId, photoId, staffId, uploadsRoot }) {
    const [rows] = await db.query(`
        SELECT p.file_path, p.photo_type
        FROM complaint_photos p
        JOIN complaints c ON c.complaint_id = p.complaint_id
        ${currentAssignment}
        WHERE p.photo_id = ? AND c.complaint_id = ? AND current_assignment.assigned_to = ?
        LIMIT 1`, [photoId, complaintId, staffId]);
    if (!rows.length) return null;
    return safePhotoPath(uploadsRoot, complaintId, rows[0]);
}

async function getCitizenOrAdminPhotoPath(db, { complaintId, photoId, uploadsRoot }) {
    const [rows] = await db.query(
        "SELECT file_path, photo_type FROM complaint_photos WHERE photo_id = ? AND complaint_id = ? LIMIT 1",
        [photoId, complaintId]
    );
    if (!rows.length) return null;
    return safePhotoPath(uploadsRoot, complaintId, rows[0]);
}

async function safePhotoPath(uploadsRoot, complaintId, photo) {
    if (!/^(CITIZEN|COMPLETION)$/.test(photo.photo_type)) return null;
    const absolute = path.resolve(uploadsRoot, photo.file_path);
    const root = path.resolve(uploadsRoot, photo.photo_type === "CITIZEN" ? "complaints" : "completion", String(complaintId));
    try {
        const [realFile, realRoot] = await Promise.all([fs.realpath(absolute), fs.realpath(root)]);
        if (!realFile.startsWith(realRoot + path.sep)) return null;
        return realFile;
    } catch {
        return null;
    }
}

async function getSourcePhotoPath(db, { complaintId, staffId, uploadsRoot, backendRoot }) {
    const [rows] = await db.query(`
        SELECT c.image_path
        FROM complaints c
        ${currentAssignment}
        WHERE c.complaint_id = ? AND current_assignment.assigned_to = ?
        LIMIT 1`, [complaintId, staffId]);
    if (!rows.length || typeof rows[0].image_path !== "string" || !rows[0].image_path.trim()) return null;
    const stored = rows[0].image_path.trim();
    if (/^https?:\/\//i.test(stored)) return null;
    const candidate = path.isAbsolute(stored) ? path.resolve(stored) : path.resolve(backendRoot, stored);
    return resolveWithinRoot(candidate, uploadsRoot);
}

async function getComplaintSourcePhotoPath(db, { complaintId, uploadsRoot, backendRoot }) {
    const [rows] = await db.query("SELECT image_path FROM complaints WHERE complaint_id = ?", [complaintId]);
    if (!rows.length || typeof rows[0].image_path !== "string" || !rows[0].image_path.trim()) return null;
    const stored = rows[0].image_path.trim();
    if (/^https?:\/\//i.test(stored)) return null;
    const candidate = path.isAbsolute(stored) ? path.resolve(stored) : path.resolve(backendRoot, stored);
    return resolveWithinRoot(candidate, uploadsRoot);
}

async function resolveWithinRoot(candidate, uploadsRoot) {
    try {
        const [realFile, realRoot] = await Promise.all([fs.realpath(candidate), fs.realpath(uploadsRoot)]);
        if (!realFile.startsWith(realRoot + path.sep)) return null;
        return realFile;
    } catch {
        return null;
    }
}

module.exports = {
    getStaffProfile, listAssignedComplaints, getAssignedComplaint,
    saveCompletionPhotos, getCompletionPhotoPath, getAssignedPhotoPath,
    getCitizenOrAdminPhotoPath, getSourcePhotoPath, getComplaintSourcePhotoPath
};
