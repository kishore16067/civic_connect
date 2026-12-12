# CivicConnect Project Audit

## Scope and limits

Audited the supplied frontend, Express server, middleware, database connection module, package configuration, and SQL file. The configured MySQL host is local, but a read-only metadata connection timed out. No database records or schema were changed. `database/schema.sql` was empty in the supplied archive; it was restored as an empty file after the audit workspace extraction, and no schema was guessed or applied.

The SQL contract below is inferred from the parameterized queries in `backend/server.js`. It is not a verified description of the live database. JavaScript syntax checks passed for all frontend and backend files, and every local CSS/JavaScript reference in the HTML resolves. Runtime/browser-console verification remained blocked by the MySQL timeout. At audit time the package's `test` command was a placeholder; it has since been replaced by the complaint tracking workflow test described below.

## Working functionality

- Citizen registration stores bcrypt password hashes and assigns the `CITIZEN` role.
- Citizen, admin, and staff login routes check roles and issue an HTTP-only, two-hour JWT cookie.
- Location lookup supports state, city, and locality selection when the `areas` table has data.
- Authenticated citizens can submit a complaint and view their own complaints.
- Public complaint totals are exposed by the stats endpoint.
- Admins can view all complaints, update complaint status, assign a department, and write status history.
- Staff can view complaints assigned to their account and move them to `IN PROGRESS` or `RESOLVED`.
- Queries shown in the backend use SQL parameters for request values; frontend complaint text is rendered with `textContent`.

## Confirmed defects fixed

- `staff-dashboard.html` referenced a stylesheet that did not exist. Added `frontend/staff-dashboard.css`.
- Admin logout had no handler and staff logout only displayed a placeholder alert. Added a cookie-clearing logout endpoint and connected both controls.
- Admin assignment offered hard-coded department IDs and no staff selection, although the API accepted a staff ID. Added protected department/staff lookup endpoints and database-backed selectors.
- Reassignment history could make an old assignee continue seeing a complaint. Staff queries now return only each complaint's latest assignment; the admin list shows its current assignment.
- Frontend files mixed `localhost` and `127.0.0.1`, which can split cookie origins. Added one shared API host configuration and connected all pages to it.
- Login cookie creation was duplicated and always set `secure: false`. Centralized token/cookie creation and enabled `Secure` cookies in production.
- Staff login did not validate missing credentials at the API boundary. Added a `400` response.
- Registration accepted untrimmed/case-varying email input and could turn a duplicate-key race into a generic server error. It now normalizes and validates input and returns `409` for duplicates.
- The login script printed form/debug values to the browser console. Removed those logs.
- Added `.gitignore` entries for the supplied `.env`, installed packages, uploads, and logs so secrets and generated files are not accidentally committed.

## Incomplete features and remaining risks

- The report form advertises a photo upload, but `report.js` does not send the selected file and the backend always inserts `image_path` as `NULL`.
- Citizen complaint tracking shows current status but does not return or display `status_history`.
- No application flow provisions ADMIN or STAFF accounts. Those roles must already exist in `users` for the login pages to work.
- There is no auth rate limiting, and admin/staff status updates accept arbitrary status transitions from their allowed lists rather than enforcing a workflow sequence.
- `backend/.env` contains local configuration and must remain private. `.gitignore` now excludes it; rotate any secret that has previously been committed or shared.
- `npm test` is only a placeholder that exits with “no test specified”; no automated test suite is supplied.
- A live browser-console/server-start audit could not be completed because the configured MySQL server timed out. Static JavaScript parsing and file-reference checks are reported separately after this audit.

## Frontend/backend connections

The pages call these backend routes:

- `POST /api/auth/register`, `/api/auth/login`, `/api/auth/admin-login`, `/api/auth/staff-login`, and `/api/auth/logout`
- `GET /api/locations/states`, `/api/locations/cities`, `/api/locations/areas`, `/api/complaints/stats`
- `POST /api/complaints`; `GET /api/complaints/my`
- `GET /api/admin/complaints`, `/api/admin/departments`, `/api/admin/staff`
- `PATCH /api/admin/complaints/:id/status`; `POST /api/admin/complaints/:id/assign`
- `GET /api/staff/complaints`; `PATCH /api/staff/complaints/:id/status`

No duplicate route paths were found. The frontend previously duplicated API host strings and role-login cookie code; those repetitions were reduced as described above.

The supplied environment config sets `FRONTEND_URL` to `http://127.0.0.1:5500`. Run the frontend at that origin (for example with a local static server) rather than opening HTML files as `file://` pages; the backend is on port 5000 and CORS permits the configured frontend origin.

## Database contract inferred from queries

The backend expects these tables and relationships:

- `users`: primary key `user_id`; profile, email, bcrypt hash, phone, and `role`. Email should be unique.
- `categories`: primary key `category_id`, `category_name`; referenced by complaints.
- `areas`: primary key `area_id`, `area_name`, `city`, `state`, and `pincode`; referenced by complaints and used for cascading location selectors.
- `departments`: primary key `department_id`, `department_name`; referenced by assignments.
- `complaints`: primary key `complaint_id`; references `users`, `categories`, and `areas`; includes title, description, nullable `image_path`, status, and creation time.
- `assignments`: primary key `assignment_id`; references complaints, departments, optional assigned staff user, and assigning admin; includes `assigned_at`. An index on `(complaint_id, assignment_id)` and `(assigned_to, assigned_at)` supports current-assignment queries.
- `status_history`: primary key (queried only for inserts); references complaint and updating user; stores previous/new status, optional remarks, and timestamp.

No migrations or seed data are present. The hard-coded report categories and empty location/department tables can cause selectors or assignments to fail. Compare the actual database with the contract above before preparing a non-destructive migration. No migration has been applied.

## Files changed in this audit

- `backend/server.js`
- `frontend/api-config.js` (added)
- `frontend/admin-dashboard.js`
- `frontend/admin-dashboard.html`
- `frontend/admin-login.html`
- `frontend/admin-login.js`
- `frontend/index.html`
- `frontend/login.html`
- `frontend/login.js`
- `frontend/my-complaints.html`
- `frontend/my-complaints.js`
- `frontend/register.html`
- `frontend/register.js`
- `frontend/report.html`
- `frontend/report.js`
- `frontend/script.js`
- `frontend/staff-dashboard.css` (added)
- `frontend/staff-dashboard.html`
- `frontend/staff-dashboard.js`
- `frontend/staff-login.html`
- `frontend/staff-login.js`
- `.gitignore` (added)

`database/schema.sql` remains empty, matching the supplied file. The live MySQL database was not modified.

## Complaint tracking implementation (2026-12-12)

### Delivered

- Complaint creation uses the existing `complaint_id` generated by MySQL and writes an initial `SUBMITTED` status-history event in the same transaction.
- Citizens can see their complaint title, category, location, submission date, and current status, then open a detail page with the five-step status timeline and complete history.
- Admins can open any complaint's detail/history. Citizens receive `404` when requesting a complaint owned by another account.
- Every new workflow event records previous status, new status, remarks, actor ID, and a microsecond timestamp. Actor name and role are joined for display.
- The supported path is `SUBMITTED → UNDER REVIEW → ASSIGNED → IN PROGRESS → RESOLVED`. Admin assignment creates the `ASSIGNED` event; staff can only progress their latest assignment to `IN PROGRESS` and `RESOLVED`. Admins can reject eligible complaints with a mandatory explanation. Terminal statuses cannot be reopened.
- An additive migration adds `previous_status` and `event_timestamp` to the existing `status_history` table when missing, preserves existing rows, and checks the existing complaint ID auto-increment/unique-key contract. It does not run automatically.

### Verification and database action

`npm test` passes the end-to-end API workflow against an isolated in-memory MySQL-compatible test double: unique IDs, citizen list/detail and ownership, admin review and assignment, staff transitions and assignment permission, invalid transitions, history fields, and rejection explanation. `node --check` passed for all project frontend/backend JavaScript files.

The real local MySQL server remained unreachable during this work, so the live schema and actual page behavior against that database could not be verified. No database migration or data change was applied. After confirming a backup and connecting to the intended database, run `cd backend && npm run db:migrate:complaint-tracking`; it reports missing required columns or complaint-ID constraints and stops rather than rebuilding tables. The tracking queries use the existing project table names (`complaints`, `status_history`, `assignments`, `categories`, `areas`, and `users`).

### Additional files changed

- `backend/complaint-workflow.js` (status map and transition rules)
- `backend/complaint-tracking.js` (transactional writes and history/detail reads)
- `backend/migrate-complaint-tracking.js` (opt-in additive migration)
- `backend/server.js` (tracking endpoints, enforcement, testable app export)
- `backend/package.json` (test and migration commands)
- `backend/test/complaint-tracking.test.js` (isolated API workflow test)
- `frontend/my-complaints.js` (complaint metadata and detail links)
- `frontend/complaint-details.html`, `frontend/complaint-details.css`, `frontend/complaint-details.js` (tracking and history view)
- `frontend/admin-dashboard.js` (valid transition choices, rejection reason, history link)
- `frontend/staff-dashboard.js` (only valid next staff status)

## Admin dashboard improvements (2026-12-12)

- Added total, pending, resolved, and rejected counters; canvas bar charts for category and city/state; recent complaints; title/ID search; status/category/state/city filters; and detail/history links.
- Preserved the existing complaint status, department assignment, individual staff assignment, logout, and full detail functionality.
- Added admin-only staff listing, secure staff creation using bcrypt cost 12, and staff password resets. Responses select only public staff fields and never return password hashes. Staff creation validates name, email, 10-digit phone, and a 12-character minimum password; duplicate emails return `409`.
- Added an admin-only feedback reader that detects existing tables named `feedback`, `feedbacks`, `citizen_feedback`, `complaint_feedback`, `ratings`, `complaint_ratings`, or `reviews`, adapts to known rating/comment column names, and selects only displayable fields. It reports when no such table exists instead of fabricating feedback.
- All `/api/admin/*` routes now use `requireRole("ADMIN")` after authentication.
- Extended the API workflow test to cover admin-only dashboard/departments/staff access, staff creation and password reset, duplicate email handling, secret-free staff responses, dashboard aggregation inputs, and both configured and missing-feedback-table behavior. `npm test` and JavaScript syntax checks pass.

The actual MySQL schema is still unreachable from this workspace. The feedback feature can display existing data only if it is stored in one of the supported existing table names and has a recognized rating/comment column. No feedback schema or account lifecycle columns were invented. Staff management includes viewing, creating, and resetting passwords; account deletion/deactivation was not added because no safe account status field or relationship policy is defined in the supplied database contract.

## Staff dashboard completion (2026-12-12)

- Added a protected staff profile endpoint showing the authenticated staff member's name, email, phone, and current assigned department names. It never selects a password field.
- Refactored the existing assigned complaints endpoint through a latest-assignment check keyed to the authenticated user. Added client search by complaint ID/title and filters for status, category, state, and city.
- Added a staff-only complaint detail/history endpoint with the complaint description, citizen, location, department, original photo availability, chronological status history, and completion photo metadata.
- Added guarded source-photo viewing and completion-photo upload/read routes. Upload accepts up to four JPEG/PNG/WebP images at 1 MB each while the complaint is `IN PROGRESS`; files are stored under the ignored backend uploads directory with random names, and metadata is stored in a new additive `complaint_photos` table. No public static upload directory is exposed.
- The existing staff status endpoint remains at the same URL and validates status and current assignment server-side. It now requires remarks when resolving a complaint. Existing cookie-clearing logout is connected to the staff dashboard and only redirects after a successful logout response.
- Added `npm run db:migrate:staff-photos`, an opt-in migration that creates only the photo metadata table using the existing complaint/user ID integer types. It was not run because MySQL remained unreachable.
- Extended the API integration test to use two different staff identities and verify private profile access, own-assignment list/detail/update/upload/photo access, cross-staff denials, admin API denial, history, required resolution remarks, and logout cookie clearing. The tests also wrote and removed a small test image in a temporary directory. `npm test` and JavaScript syntax checks pass.

The real database and browser were not available for live testing. Run the photo migration from `backend` after connecting to the intended database: `npm run db:migrate:staff-photos`. Original complaint image files must be stored beneath `backend/uploads` for the guarded source-photo endpoint to serve them; external image URLs are not redirected or embedded.

## Phase 5: complaint image uploads (2026-12-12)

- Added Multer memory-based multipart handling for citizen complaint submission and the existing staff completion-photo route. The existing route paths remain in place. The client now sends `photos` multipart fields; JSON complaint submissions without files continue to work.
- Kept the previous staff completion-photo JSON body accepted for existing clients while switching the current staff UI to Multer multipart uploads.
- Citizen submission supports up to four JPEG/JPG, PNG, or WebP images at 2 MB each, with client previews/removal and server-side MIME plus file-signature validation. Files are named with random UUIDs and written under the configurable `CIVIC_UPLOADS_DIR` (defaults to `backend/uploads`); the original filename is never used for a path.
- Reused `complaint_photos` for citizen and completion images, with `photo_type` to separate the two. Complaint metadata and files are created transactionally, and files are removed if database creation fails. The first citizen photo path is also stored in existing `complaints.image_path` for compatibility. The additive migration upgrades the existing metadata table if present and backfills compatible legacy image paths without duplicating existing rows.
- Authenticated, assignment/ownership-scoped image endpoints serve citizen photos to their owner, completion and complaint photos to the currently assigned staff member, and complaint photos to admins. They do not mount the uploads directory publicly, resolve stored paths within the upload root, validate image signatures before serving, and set private/no-store and `nosniff` headers.
- Added photo galleries and click-to-preview support to My Complaints, shared citizen/admin complaint details, and staff complaint details. Missing photos are hidden or reported as unavailable.
- `npm test` exercises one and multiple citizen uploads across PNG/JPEG/WebP, unsupported MIME, mismatched image content, oversize and file-count failures, unauthenticated/non-citizen upload attempts, owner/admin photo access, staff source/completion image access, multipart and prior JSON completion uploads, citizen access to completion images, and denial to another staff/citizen. JavaScript syntax checks pass; Multer is installed as a runtime dependency.

The live MySQL server was unavailable, so the database migration and browser flow could not be exercised against live data. Run `npm run db:migrate:complaint-tracking` and `npm run db:migrate:staff-photos` from `backend` after connecting to the intended database. No live database changes were made.
# Phase 6 — Citizen Profile and Feedback

Implemented citizen-only profile retrieval/update and password change APIs, using the existing JWT cookie middleware. Profile reads expose only name, email, phone, optional existing account creation timestamp, and complaint aggregates. Feedback can be added or edited only by the complaint owner after resolution; the admin feedback API joins citizen and complaint metadata without selecting private account columns. Complaint details now expose saved feedback to the owner and admin, and the existing admin panel links to the detail view.

Database addition: run `cd backend` then `npm run db:migrate:citizen-feedback`. The migration creates one `complaint_feedback` table, derives complaint/user ID column types from the existing database, uses a unique complaint key for one editable rating per complaint, and does not modify existing records. The project workspace's `database/schema.sql` is empty and MySQL is not available in this environment, so the migration was not run against a live database. The account creation date is returned only if the existing `users` table has a recognized creation timestamp column; otherwise the UI says it is unavailable (no invented historical date).

Added `frontend/citizen-profile.html`, `citizen-profile.css`, and `citizen-profile.js`; modified complaint details, My Complaints navigation, admin feedback rendering, backend routes, package scripts, and the API workflow tests. Automated tests exercise owner/role checks, feedback validation/edit/read, profile privacy/update, and password verification/hash storage.

## Phase 7: UI/UX design and responsiveness (2026-12-12)

- Added the shared `frontend/civic-ui.css` design layer and linked it from all 12 HTML pages. It standardizes the civic palette, typography, controls, cards, focus rings, message styles, and responsive layouts while retaining the existing page styles and JavaScript/API wiring.
- Expanded the existing homepage with a public-service features section, clearer complaint CTA, footer navigation, and decorative icon accessibility labels. Existing API-fed statistics and How It Works content remain in place.
- Added responsive breakpoints for dashboard filters/cards/actions, complaint details and timelines, profile forms, and navigation; honors reduced-motion preferences and avoids page-level horizontal overflow.
- Added live status announcements and disabled submit buttons while citizen/admin/staff sign-in, citizen registration, profile/password changes, and feedback submissions are in progress.
- Verification: all HTML stylesheet references resolve across 12 pages; `node --check` passes for all frontend scripts; backend `npm test` passes. A browser view of the homepage was inspected at desktop size and at a narrow phone-scale zoom. MySQL/API-backed interactions and an exhaustive device-emulation pass were unavailable, so login and protected dashboards were not validated with live accounts in this phase.

## Phase 8: security audit, testing, and final bug fixes (2026-12-12)

- Removed the configured MySQL database name from the public health-check response; health checks return connection status only.
- Restricted credentialed CORS requests to the explicit `FRONTEND_URL` allowlist (supports comma-separated origins), with a JSON 403 response for unapproved origins.
- Pinned JWT signing and verification to HS256 and reject tokens with invalid user IDs or roles. Kept the HTTP-only, SameSite=Lax cookie and existing production Secure behavior.
- Added a per-process login throttle of 10 attempts per IP per 15 minutes, reset after successful authentication. It returns 429 and `Retry-After` without exposing account existence.
- Replaced admin/staff authentication `SELECT *` queries with explicit credential columns, and role-scoped admin/citizen login lookups to reduce unnecessary reads and account-role enumeration.
- Stopped logging full SQL/database error objects and messages from backend routes/migrations. Staff complaint detail responses no longer include the citizen's internal user ID.
- Expanded the isolated mocked-MySQL API integration test for registration, citizen/admin/two staff logins, bcrypt storage, HTTP-only cookies, logout clearing, JWT algorithm/role validation, allowed and rejected CORS origins, login throttling, access control, complaints, assignments, image validation/access, history, profiles, passwords, and feedback.
- Verification: `npm test` passes (1 API integration test); `node --check` passes for all frontend/backend JavaScript; local CSS/JS references resolve across all 12 frontend pages. No production database was accessed or changed. Live database/browser-console testing remains unavailable in this environment.
