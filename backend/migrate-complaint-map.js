require("dotenv").config();
const db = require("./db");

async function migrate() {
    try {
        const [tables] = await db.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'complaints'");
        if (!tables.length) throw new Error("The existing complaints table was not found; no changes were made.");

        const [columns] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'complaints'");
        const names = new Set(columns.map(column => column.COLUMN_NAME));
        const additions = [
            ["latitude", "DECIMAL(10,7) NULL"],
            ["longitude", "DECIMAL(10,7) NULL"],
            ["location_address", "VARCHAR(500) NULL"]
        ];
        for (const [name, definition] of additions) {
            if (!names.has(name)) await db.query(`ALTER TABLE complaints ADD COLUMN ${name} ${definition}`);
        }
        console.log("Complaint map fields are ready. Existing complaints were preserved.");
    } finally {
        await db.end?.();
    }
}

migrate().catch(error => {
    console.error("Complaint map migration failed:", error.message || error.code || "unknown");
    process.exitCode = 1;
});
