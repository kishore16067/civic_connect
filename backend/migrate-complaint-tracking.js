require("dotenv").config();
const db = require("./db");

async function migrate() {
    const [complaintColumns] = await db.query("SHOW COLUMNS FROM complaints");
    const complaintId = complaintColumns.find((column) => column.Field === "complaint_id");
    if (!complaintId || !String(complaintId.Extra).includes("auto_increment")) {
        throw new Error("complaints.complaint_id must already be AUTO_INCREMENT so each new complaint receives a unique ID. No complaint data was changed.");
    }
    const [complaintIndexes] = await db.query("SHOW INDEX FROM complaints");
    if (!complaintIndexes.some((index) => index.Column_name === "complaint_id" && Number(index.Non_unique) === 0)) {
        throw new Error("complaints.complaint_id must already have a unique index. No complaint data was changed.");
    }

    const [historyColumns] = await db.query("SHOW COLUMNS FROM status_history");
    const columnNames = new Set(historyColumns.map((column) => column.Field));
    const required = ["complaint_id", "old_status", "new_status", "updated_by", "remarks"];
    const missing = required.filter((name) => !columnNames.has(name));
    if (missing.length) {
        throw new Error(`status_history is missing required existing columns: ${missing.join(", ")}. No migration was applied.`);
    }

    if (!columnNames.has("previous_status")) {
        await db.query("ALTER TABLE status_history ADD COLUMN previous_status VARCHAR(50) NULL AFTER old_status");
        await db.query("UPDATE status_history SET previous_status = old_status WHERE previous_status IS NULL AND old_status <> new_status");
        console.log("Added status_history.previous_status; preserved existing history rows.");
    }

    const [updatedColumns] = await db.query("SHOW COLUMNS FROM status_history");
    const updatedNames = new Set(updatedColumns.map((column) => column.Field));
    if (!updatedNames.has("event_timestamp")) {
        await db.query("ALTER TABLE status_history ADD COLUMN event_timestamp DATETIME(6) NULL");
        const priorTimestamp = ["created_at", "updated_at", "timestamp"].find((name) => updatedNames.has(name));
        if (priorTimestamp) {
            await db.query(`UPDATE status_history SET event_timestamp = \`${priorTimestamp}\` WHERE event_timestamp IS NULL`);
            console.log(`Copied existing ${priorTimestamp} values into event_timestamp.`);
        } else {
            console.log("Added event_timestamp. Existing entries without a source timestamp remain NULL; new events will be timestamped.");
        }
    }

    const [indexRows] = await db.query("SHOW INDEX FROM status_history");
    const hasHistoryLookupIndex = indexRows.some((row) => row.Column_name === "complaint_id");
    if (!hasHistoryLookupIndex) {
        await db.query("CREATE INDEX idx_status_history_complaint ON status_history (complaint_id, event_timestamp)");
        console.log("Added a complaint history lookup index.");
    }
    console.log("Complaint tracking migration finished. No records were deleted.");
}

migrate().catch((error) => {
    console.error("Complaint tracking migration failed:", error.code || "unknown");
    process.exitCode = 1;
}).finally(() => db.end());

