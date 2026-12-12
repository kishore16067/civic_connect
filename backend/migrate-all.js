const { spawnSync } = require("node:child_process");
const path = require("node:path");

const migrations = [
    "migrate-complaint-tracking.js",
    "migrate-staff-photos.js",
    "migrate-citizen-feedback.js",
    "migrate-location-district.js",
    "migrate-complaint-map.js"
];

for (const migration of migrations) {
    console.log(`\nRunning ${migration}...`);
    const result = spawnSync(process.execPath, [path.join(__dirname, migration)], {
        cwd: __dirname,
        env: process.env,
        stdio: "inherit"
    });
    if (result.error || result.status !== 0) {
        console.error(`Migration run stopped at ${migration}. No later migrations were attempted.`);
        process.exit(result.status || 1);
    }
}

console.log("\nAll CivicConnect feature migrations completed.");
