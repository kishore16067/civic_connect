require("dotenv").config();
const db = require("./db");

async function migrate() {
    try {
        const [tables] = await db.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'areas'");
        if (!tables.length) throw new Error("The existing areas table was not found; no changes were made.");

        const [columns] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'areas' AND COLUMN_NAME = 'district'");
        if (!columns.length) await db.query("ALTER TABLE areas ADD COLUMN district VARCHAR(120) NULL AFTER city");

        const [indexes] = await db.query("SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'areas' AND INDEX_NAME = 'idx_areas_state_district'");
        if (!indexes.length) await db.query("ALTER TABLE areas ADD INDEX idx_areas_state_district (state, district)");
        console.log("Location schema is ready. Existing areas and complaint records were preserved.");
    } finally {
        await db.end?.();
    }
}

migrate().catch(error => {
    console.error("Location migration failed:", error.message || error.code || "unknown");
    process.exitCode = 1;
});
