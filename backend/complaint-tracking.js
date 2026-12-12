const { STATUS, canAdminTransition, canStaffTransition, canAssign } = require("./complaint-workflow");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const latestAssignmentJoin = `
    LEFT JOIN (
        SELECT a1.complaint_id, a1.department_id, a1.assigned_to, a1.assigned_at
        FROM assignments a1
        JOIN (
            SELECT complaint_id, MAX(assignment_id) AS assignment_id
            FROM assignments
            GROUP BY complaint_id
        ) latest ON latest.assignment_id = a1.assignment_id
    ) current_assignment ON current_assignment.complaint_id = c.complaint_id
    LEFT JOIN departments d ON d.department_id = current_assignment.department_id
    LEFT JOIN users assigned_staff ON assigned_staff.user_id = current_assignment.assigned_to`;

async function createComplaint(db, { userId, title, categoryId, description, areaId, latitude = null, longitude = null, locationAddress = null, photos = [], uploadsRoot }) {
    const connection = await db.getConnection();
    const savedPaths = [];
    let photoDirectory = null;
    try {
        await connection.beginTransaction();
        let complaintId;
        const prepareFile = photo => ({ ...photo, filename: `${crypto.randomUUID()}.${photo.extension}` });
        const preparedPhotos = photos.map(prepareFile);
        const [result] = await connection.execute(
            `INSERT INTO complaints
                (user_id, category_id, area_id, title, description, image_path, status, latitude, longitude, location_address)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [userId, categoryId, areaId, title, description, null, STATUS.SUBMITTED, latitude, longitude, locationAddress]
        );
        complaintId = result.insertId;
        if (!Number.isSafeInteger(Number(complaintId)) || Number(complaintId) <= 0) {
            throw new Error("The database did not return a unique complaint ID");
        }
        if (preparedPhotos.length) {
            photoDirectory = path.join(uploadsRoot, "complaints", String(complaintId));
            await fs.mkdir(photoDirectory, { recursive: true });
            const firstRelativePath = path.posix.join("complaints", String(complaintId), preparedPhotos[0].filename);
            await connection.execute("UPDATE complaints SET image_path = ? WHERE complaint_id = ?", [firstRelativePath, complaintId]);
            for (const photo of preparedPhotos) {
                const absolutePath = path.join(photoDirectory, photo.filename);
                await fs.writeFile(absolutePath, photo.buffer, { flag: "wx", mode: 0o600 });
                savedPaths.push(absolutePath);
                const relativePath = path.posix.join("complaints", String(complaintId), photo.filename);
                await connection.execute(
                    "INSERT INTO complaint_photos (complaint_id, uploaded_by, photo_type, file_path) VALUES (?, ?, 'CITIZEN', ?)",
                    [complaintId, userId, relativePath]
                );
            }
        }
        await connection.execute(
            `INSERT INTO status_history
                (complaint_id, old_status, previous_status, new_status, updated_by, remarks, event_timestamp)
             VALUES (?, ?, NULL, ?, ?, ?, CURRENT_TIMESTAMP(6))`,
            [complaintId, STATUS.SUBMITTED, STATUS.SUBMITTED, userId, "Complaint submitted"]
        );
        await connection.commit();
        return complaintId;
    } catch (error) {
        await connection.rollback().catch(() => {});
        await Promise.all(savedPaths.map(file => fs.unlink(file).catch(() => {})));
        if (photoDirectory) await fs.rmdir(photoDirectory).catch(() => {});
        throw error;
    } finally {
        connection.release();
    }
}

async function listCitizenComplaints(db, userId) {
    const [complaints] = await db.query(
        `SELECT c.complaint_id, c.title, c.status, c.created_at, c.latitude, c.longitude, c.location_address, c.image_path AS source_photo_path,
                cat.category_name, a.area_name, a.city, a.district, a.state,
                d.department_name, assigned_staff.full_name AS assigned_staff
         FROM complaints c
         JOIN categories cat ON cat.category_id = c.category_id
         JOIN areas a ON a.area_id = c.area_id
         ${latestAssignmentJoin}
         WHERE c.user_id = ?
         ORDER BY c.created_at DESC, c.complaint_id DESC`,
        [userId]
    );
    if (!complaints.length) return complaints;
    const ids = complaints.map(complaint => complaint.complaint_id);
    const [photos] = await db.query(
        "SELECT complaint_id, photo_id, photo_type FROM complaint_photos WHERE complaint_id IN (?) ORDER BY uploaded_at ASC, photo_id ASC",
        [ids]
    );
    const byComplaint = new Map();
    for (const photo of photos) {
        if (!byComplaint.has(photo.complaint_id)) byComplaint.set(photo.complaint_id, []);
        byComplaint.get(photo.complaint_id).push(photo);
    }
    return complaints.map(({ source_photo_path, ...complaint }) => ({
        ...complaint,
        has_legacy_photo: Boolean(source_photo_path) && !(byComplaint.get(complaint.complaint_id) || []).some(photo => photo.photo_type === "CITIZEN"),
        photos: byComplaint.get(complaint.complaint_id) || []
    }));
}

async function getComplaintWithHistory(db, complaintId) {
    const [complaints] = await db.query(
        `SELECT c.complaint_id, c.user_id, c.title, c.description, c.status, c.created_at,
                c.latitude, c.longitude, c.location_address,
                c.image_path AS source_photo_path,
                cat.category_name, a.area_name, a.city, a.district, a.state,
                d.department_name, assigned_staff.full_name AS assigned_staff
         FROM complaints c
         JOIN categories cat ON cat.category_id = c.category_id
         JOIN areas a ON a.area_id = c.area_id
         ${latestAssignmentJoin}
         WHERE c.complaint_id = ?
         LIMIT 1`,
        [complaintId]
    );
    if (!complaints.length) return null;

    const [[history], [photos]] = await Promise.all([
      db.query(
        `SELECT h.previous_status,
                h.new_status,
                h.remarks,
                h.updated_by,
                h.event_timestamp AS timestamp,
                actor.full_name AS updated_by_name,
                actor.role AS updated_by_role
         FROM status_history h
         LEFT JOIN users actor ON actor.user_id = h.updated_by
         WHERE h.complaint_id = ?
         ORDER BY h.event_timestamp ASC`,
        [complaintId]
      ),
      db.query("SELECT photo_id, photo_type, uploaded_by, uploaded_at FROM complaint_photos WHERE complaint_id = ? ORDER BY uploaded_at ASC, photo_id ASC", [complaintId])
    ]);
    const { source_photo_path, ...complaint } = complaints[0];
    return {
        ...complaint,
        has_legacy_photo: Boolean(source_photo_path) && !photos.some(photo => photo.photo_type === "CITIZEN"),
        citizen_photos: photos.filter(photo => photo.photo_type === "CITIZEN"),
        completion_photos: photos.filter(photo => photo.photo_type === "COMPLETION"),
        history
    };
}

async function transitionComplaint(db, { complaintId, actorId, role, nextStatus, remarks }) {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
            "SELECT complaint_id, status FROM complaints WHERE complaint_id = ? FOR UPDATE",
            [complaintId]
        );
        if (!rows.length) {
            await connection.rollback();
            return { error: "not_found" };
        }

        const currentStatus = rows[0].status;
        if (role === "ADMIN") {
            if (!canAdminTransition(currentStatus, nextStatus)) {
                await connection.rollback();
                return { error: "invalid_transition", currentStatus };
            }
            if (nextStatus === STATUS.REJECTED && !remarks) {
                await connection.rollback();
                return { error: "rejection_reason_required" };
            }
        } else if (role === "STAFF") {
            if (!canStaffTransition(currentStatus, nextStatus)) {
                await connection.rollback();
                return { error: "invalid_transition", currentStatus };
            }
            const [assignments] = await connection.execute(
                `SELECT assignment_id FROM assignments
                 WHERE complaint_id = ? AND assigned_to = ?
                 ORDER BY assignment_id DESC LIMIT 1`,
                [complaintId, actorId]
            );
            const [latest] = await connection.execute(
                `SELECT assignment_id FROM assignments
                 WHERE complaint_id = ?
                 ORDER BY assignment_id DESC LIMIT 1`,
                [complaintId]
            );
            if (!assignments.length || !latest.length || assignments[0].assignment_id !== latest[0].assignment_id) {
                await connection.rollback();
                return { error: "not_assigned" };
            }
        } else {
            await connection.rollback();
            return { error: "forbidden" };
        }

        await connection.execute(
            "UPDATE complaints SET status = ? WHERE complaint_id = ?",
            [nextStatus, complaintId]
        );
        await connection.execute(
            `INSERT INTO status_history
                (complaint_id, old_status, previous_status, new_status, updated_by, remarks, event_timestamp)
             VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6))`,
            [complaintId, currentStatus, currentStatus, nextStatus, actorId, remarks || null]
        );
        await connection.commit();
        return { previousStatus: currentStatus, newStatus: nextStatus };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function assignComplaint(db, { complaintId, adminId, departmentId, staffId }) {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
            "SELECT complaint_id, status FROM complaints WHERE complaint_id = ? FOR UPDATE",
            [complaintId]
        );
        if (!rows.length) {
            await connection.rollback();
            return { error: "not_found" };
        }
        const currentStatus = rows[0].status;
        if (!canAssign(currentStatus)) {
            await connection.rollback();
            return { error: "invalid_transition", currentStatus };
        }
        const [departments] = await connection.execute(
            "SELECT department_id, department_name FROM departments WHERE department_id = ?",
            [departmentId]
        );
        if (!departments.length) {
            await connection.rollback();
            return { error: "invalid_department" };
        }
        let staffName = null;
        if (staffId !== null) {
            const [staff] = await connection.execute(
                "SELECT user_id, full_name FROM users WHERE user_id = ? AND role = 'STAFF'",
                [staffId]
            );
            if (!staff.length) {
                await connection.rollback();
                return { error: "invalid_staff" };
            }
            staffName = staff[0].full_name;
        }

        await connection.execute(
            `INSERT INTO assignments (complaint_id, department_id, assigned_to, assigned_by)
             VALUES (?, ?, ?, ?)`,
            [complaintId, departmentId, staffId, adminId]
        );

        if (currentStatus === STATUS.UNDER_REVIEW) {
            await connection.execute("UPDATE complaints SET status = ? WHERE complaint_id = ?", [STATUS.ASSIGNED, complaintId]);
            const remarks = `Assigned to ${departments[0].department_name}${staffName ? ` · ${staffName}` : ""}`;
            await connection.execute(
                `INSERT INTO status_history
                    (complaint_id, old_status, previous_status, new_status, updated_by, remarks, event_timestamp)
                 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6))`,
                [complaintId, currentStatus, currentStatus, STATUS.ASSIGNED, adminId, remarks]
            );
        }
        await connection.commit();
        return { status: currentStatus === STATUS.UNDER_REVIEW ? STATUS.ASSIGNED : currentStatus };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = { createComplaint, listCitizenComplaints, getComplaintWithHistory, transitionComplaint, assignComplaint };
