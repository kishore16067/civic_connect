require("dotenv").config();
const db = require("./db");

function supportedIntegerType(type) {
    return /^(tinyint|smallint|mediumint|int|bigint)(?:\(\d+\))?(?: unsigned)?$/i.test(String(type || ""));
}

async function migrate() {
    const [complaintColumns] = await db.query("SHOW COLUMNS FROM complaints");
    const [userColumns] = await db.query("SHOW COLUMNS FROM users");
    const complaintId = complaintColumns.find(column => column.Field === "complaint_id");
    const complaintImagePath = complaintColumns.find(column => column.Field === "image_path");
    const userId = userColumns.find(column => column.Field === "user_id");
    if (!complaintId || !complaintImagePath || !userId || !supportedIntegerType(complaintId.Type) || !supportedIntegerType(userId.Type)) {
        throw new Error("Expected integer complaint/user IDs and complaints.image_path; no photo table was changed.");
    }

    await db.query(`CREATE TABLE IF NOT EXISTS complaint_photos (
        photo_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        complaint_id ${complaintId.Type} NOT NULL,
        uploaded_by ${userId.Type} NOT NULL,
        photo_type ENUM('CITIZEN', 'COMPLETION') NOT NULL DEFAULT 'COMPLETION',
        file_path VARCHAR(500) NOT NULL,
        uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_complaint_photos_complaint (complaint_id, uploaded_at)
    ) ENGINE=InnoDB`);

    const [photoColumns] = await db.query("SHOW COLUMNS FROM complaint_photos");
    const photoColumnNames = new Set(photoColumns.map(column => column.Field));
    const requiredPhotoColumns = ["photo_id", "complaint_id", "uploaded_by", "file_path", "uploaded_at"];
    const missingPhotoColumns = requiredPhotoColumns.filter(column => !photoColumnNames.has(column));
    if (missingPhotoColumns.length) throw new Error(`Existing complaint_photos table is missing: ${missingPhotoColumns.join(", ")}. No rows were deleted.`);
    if (!photoColumnNames.has("photo_type")) {
        await db.query("ALTER TABLE complaint_photos ADD COLUMN photo_type ENUM('CITIZEN', 'COMPLETION') NOT NULL DEFAULT 'COMPLETION' AFTER uploaded_by");
    }
    const [indexes] = await db.query("SHOW INDEX FROM complaint_photos");
    if (!indexes.some(index => index.Column_name === "complaint_id")) {
        await db.query("CREATE INDEX idx_complaint_photos_complaint_type ON complaint_photos (complaint_id, photo_type, uploaded_at)");
    }

    // Backfill legacy single-photo paths only when the metadata row does not already exist.
    await db.query(`
        INSERT INTO complaint_photos (complaint_id, uploaded_by, photo_type, file_path)
        SELECT c.complaint_id, c.user_id, 'CITIZEN', c.image_path
        FROM complaints c
        WHERE c.image_path IS NOT NULL AND c.image_path <> ''
          AND c.image_path LIKE CONCAT('complaints/', c.complaint_id, '/%')
          AND NOT EXISTS (
              SELECT 1 FROM complaint_photos p
              WHERE p.complaint_id = c.complaint_id AND p.photo_type = 'CITIZEN' AND p.file_path = c.image_path
          )
    `);
    console.log("Complaint photo metadata is ready. Existing complaint and user rows were preserved.");
}

migrate().catch(error => {
    console.error("Staff photo migration failed:", error.code || "unknown");
    process.exitCode = 1;
}).finally(() => db.end());

