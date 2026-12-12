require("dotenv").config();
const db = require("./db");

async function migrate() {
    try {
        const [columns] = await db.query(`SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
            FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
            AND ((TABLE_NAME = 'complaints' AND COLUMN_NAME = 'complaint_id')
            OR (TABLE_NAME = 'users' AND COLUMN_NAME = 'user_id'))`);
        const complaintId = columns.find(column => column.TABLE_NAME === "complaints")?.COLUMN_TYPE;
        const userId = columns.find(column => column.TABLE_NAME === "users")?.COLUMN_TYPE;
        if (!complaintId || !userId || !/^(tinyint|smallint|mediumint|int|bigint)(\(\d+\))?( unsigned)?$/i.test(complaintId) || !/^(tinyint|smallint|mediumint|int|bigint)(\(\d+\))?( unsigned)?$/i.test(userId)) {
            throw new Error("Expected integer IDs in existing users and complaints tables; no schema changes were made.");
        }
        await db.query(`CREATE TABLE IF NOT EXISTS complaint_feedback (
            feedback_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            complaint_id ${complaintId} NOT NULL,
            user_id ${userId} NOT NULL,
            rating TINYINT UNSIGNED NOT NULL,
            comments VARCHAR(2000) NOT NULL DEFAULT '',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (feedback_id),
            UNIQUE KEY uq_complaint_feedback_complaint (complaint_id),
            KEY idx_complaint_feedback_user (user_id),
            CONSTRAINT chk_complaint_feedback_rating CHECK (rating BETWEEN 1 AND 5)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        console.log("Citizen feedback schema is ready (complaint_feedback).");
    } finally {
        await db.end?.();
    }
}

migrate().catch(error => {
    console.error("Citizen feedback migration failed:", error.code || "unknown");
    process.exitCode = 1;
});

