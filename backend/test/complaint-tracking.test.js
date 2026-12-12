const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcrypt");

process.env.JWT_SECRET = "test-only-secret-do-not-use-in-production";
process.env.FRONTEND_URL = "http://localhost:5173";
process.env.CIVIC_UPLOADS_DIR = path.join(os.tmpdir(), `civicconnect-staff-upload-test-${process.pid}`);

const records = new Map();
const histories = new Map();
const assignments = new Map();
const complaintPhotos = new Map();
const staffPasswords = new Map();
const departmentRows = new Map([[7, { department_id: 7, department_name: "Public Works" }]]);
let nextComplaintId = 100;
let nextStaffId = 7;
let nextCitizenId = 6;
let nextDepartmentId = 8;
const feedbackRows = new Map();
let feedbackTableAvailable = true;
const people = new Map([
    [1, { user_id: 1, full_name: "Citizen One", email: "citizen@example.test", phone: "1234567890", password: bcrypt.hashSync("CurrentPassword123!", 4), role: "CITIZEN" }],
    [2, { user_id: 2, full_name: "Admin One", email: "admin@example.test", password: bcrypt.hashSync("AdminSecurePassword123!", 4), role: "ADMIN" }],
    [3, { user_id: 3, full_name: "Staff One", email: "staff1@example.test", phone: "1111111111", password: bcrypt.hashSync("StaffOneSecurePassword123!", 4), role: "STAFF" }],
    [4, { user_id: 4, full_name: "Citizen Two", email: "citizen2@example.test", phone: "2222222222", password: bcrypt.hashSync("CitizenTwoPassword123!", 4), role: "CITIZEN" }],
    [5, { user_id: 5, full_name: "Staff Two", email: "staff2@example.test", phone: "2222222222", password: bcrypt.hashSync("StaffTwoSecurePassword123!", 4), role: "STAFF" }]
]);

function wrapped(rows) { return [rows, []]; }
function toHistoryRow(event) {
    const person = people.get(event.updated_by);
    return {
        previous_status: event.previous_status,
        new_status: event.new_status,
        remarks: event.remarks,
        updated_by: event.updated_by,
        timestamp: event.timestamp,
        updated_by_name: person?.full_name || null,
        updated_by_role: person?.role || null
    };
}

const pool = {
    async execute(sql, values = []) { return this.query(sql, values); },
    async getConnection() {
        return {
            async beginTransaction() {},
            async commit() {},
            async rollback() {},
            release() {},
            async execute(sql, values = []) {
                const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
                if (q.startsWith("insert into complaints")) {
                    const id = nextComplaintId++;
                    records.set(id, {
                        complaint_id: id,
                        user_id: values[0],
                        category_id: values[1],
                        area_id: values[2],
                        title: values[3],
                        description: values[4],
                        image_path: values[5],
                        status: values[6],
                        latitude: values[7] ?? null,
                        longitude: values[8] ?? null,
                        location_address: values[9] ?? null,
                        created_at: new Date("2026-12-01T09:00:00Z")
                    });
                    histories.set(id, []);
                    assignments.set(id, []);
                    complaintPhotos.set(id, []);
                    return [{ insertId: id }, []];
                }
                if (q.startsWith("select complaint_id, status from complaints")) {
                    const row = records.get(Number(values[0]));
                    return wrapped(row ? [{ complaint_id: row.complaint_id, status: row.status }] : []);
                }
                if (q.startsWith("select c.status from complaints c")) {
                    const complaintId = Number(values[0]);
                    const staffId = Number(values[1]);
                    const row = records.get(complaintId);
                    const latest = (assignments.get(complaintId) || []).at(-1);
                    return wrapped(row && latest?.assigned_to === staffId ? [{ status: row.status }] : []);
                }
                if (q.startsWith("update complaints set status")) {
                    records.get(Number(values[1])).status = values[0];
                    return [{ affectedRows: 1 }, []];
                }
                if (q.startsWith("update complaints set image_path")) {
                    records.get(Number(values[1])).image_path = values[0];
                    return [{ affectedRows: 1 }, []];
                }
                if (q.startsWith("insert into status_history")) {
                    const complaintId = Number(values[0]);
                    const initial = q.includes("null, ?, ?, ?");
                    histories.get(complaintId).push(initial ? {
                        previous_status: null,
                        new_status: values[2],
                        updated_by: values[3],
                        remarks: values[4],
                        timestamp: new Date()
                    } : {
                        previous_status: values[2],
                        new_status: values[3],
                        updated_by: values[4],
                        remarks: values[5],
                        timestamp: new Date()
                    });
                    return [{ insertId: 1 }, []];
                }
                if (q.includes("from assignments") && q.includes("assigned_to = ?")) {
                    const matches = (assignments.get(Number(values[0])) || []).filter(a => a.assigned_to === Number(values[1]));
                    const latest = matches.at(-1);
                    return wrapped(latest ? [{ assignment_id: latest.assignment_id }] : []);
                }
                if (q.includes("from assignments") && q.includes("order by assignment_id desc")) {
                    const latest = (assignments.get(Number(values[0])) || []).at(-1);
                    return wrapped(latest ? [{ assignment_id: latest.assignment_id }] : []);
                }
        if (q.startsWith("select department_id, department_name")) return wrapped([...departmentRows.values()]);
                if (q.startsWith("select user_id, full_name from users")) {
                    const staff = people.get(Number(values[0]));
                    return wrapped(staff?.role === "STAFF" ? [{ user_id: staff.user_id, full_name: staff.full_name }] : []);
                }
                if (q.startsWith("insert into assignments")) {
                    const complaintId = Number(values[0]);
                    const rows = assignments.get(complaintId);
                    rows.push({ assignment_id: rows.length + 1, complaint_id: complaintId, department_id: values[1], assigned_to: values[2], assigned_by: values[3] });
                    return [{ insertId: rows.length }, []];
                }
                if (q.startsWith("insert into complaint_photos")) {
                    const [complaintId, uploadedBy, filePath] = values;
                    const rows = complaintPhotos.get(Number(complaintId));
                    const photo_id = rows.length + 1;
                    rows.push({ photo_id, complaint_id: Number(complaintId), uploaded_by: uploadedBy, photo_type: q.includes("'citizen'") ? "CITIZEN" : "COMPLETION", file_path: filePath, uploaded_at: new Date() });
                    return [{ insertId: photo_id }, []];
                }
                throw new Error(`Unexpected fake DB execute: ${q}`);
            }
        };
    },
    async query(sql, values = []) {
        const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
        if (q.startsWith("select 1 as connected")) return wrapped([{ connected: 1 }]);
        if (q.startsWith("select user_id, full_name, email, password, role from users where email = ?")) {
            const user = [...people.values()].find(person => person.email?.toLowerCase() === String(values[0]).toLowerCase());
            const expectedRole = q.includes("role = 'admin'") ? "ADMIN" : q.includes("role = 'citizen'") ? "CITIZEN" : null;
            return wrapped(user && (!expectedRole || user.role === expectedRole) ? [{ user_id: user.user_id, full_name: user.full_name, email: user.email, password: user.password, role: user.role }] : []);
        }
        if (q.startsWith("select user_id, full_name, email, phone from users")) { const p = people.get(Number(values[0])); return wrapped(p?.role === "CITIZEN" ? [{ user_id: p.user_id, full_name: p.full_name, email: p.email, phone: p.phone }] : []); }
        if (q.startsWith("show columns from users")) return wrapped([{ Field: "user_id" }, { Field: "full_name" }, { Field: "email" }, { Field: "phone" }, { Field: "role" }]);
        if (q.startsWith("select count(*) as total")) return wrapped([{ total: [...records.values()].filter(r => r.user_id === Number(values[0])).length, submitted: 0, in_progress: 0, resolved: 0, rejected: 0, pending: 0 }]);
        if (q.startsWith("update users set full_name")) { const p = people.get(Number(values[2])); if (!p || p.role !== "CITIZEN") return [{ affectedRows: 0 }, []]; p.full_name = values[0]; p.phone = values[1]; return [{ affectedRows: 1 }, []]; }
        if (q.startsWith("select password from users")) { const p = people.get(Number(values[0])); return wrapped(p?.role === "CITIZEN" ? [{ password: p.password }] : []); }
        if (q.startsWith("update users set password")) { const userId = Number(values[1]); const p = people.get(userId); if (p?.role === "CITIZEN") { p.password = values[0]; return [{ affectedRows: 1 }, []]; } if (p?.role === "STAFF") { staffPasswords.set(userId, values[0]); return [{ affectedRows: 1 }, []]; } return [{ affectedRows: 0 }, []]; }
        if (q.startsWith("select complaint_id, status from complaints where complaint_id = ? and user_id = ?")) { const row = records.get(Number(values[0])); return wrapped(row?.user_id === Number(values[1]) ? [{ complaint_id: row.complaint_id, status: row.status }] : []); }
        if (q.startsWith("insert into complaint_feedback")) { const [id, uid, rating, comments] = values; const old = feedbackRows.get(Number(id)); feedbackRows.set(Number(id), { feedback_id: old?.feedback_id || feedbackRows.size + 1, complaint_id: Number(id), user_id: Number(uid), rating, comments, created_at: old?.created_at || new Date(), updated_at: new Date() }); return [{ affectedRows: 1 }, []]; }
        if (q.startsWith("select feedback_id, rating, comments")) {
            if (!feedbackTableAvailable) throw Object.assign(new Error("Table is missing"), { code: "ER_NO_SUCH_TABLE" });
            return wrapped(feedbackRows.has(Number(values[0])) ? [feedbackRows.get(Number(values[0]))] : []);
        }
        if (q.startsWith("select f.feedback_id, f.complaint_id")) return wrapped([...feedbackRows.values()].map(f => ({ feedback_id: f.feedback_id, complaint_id: f.complaint_id, citizen_name: people.get(f.user_id)?.full_name, complaint_title: records.get(f.complaint_id)?.title, rating: f.rating, comment: f.comments, created_at: f.created_at, updated_at: f.updated_at })));
        if (q.startsWith("select user_id, full_name, email, phone, role from users where user_id = ?")) {
            const user = people.get(Number(values[0]));
            return wrapped(user?.role === "STAFF" ? [{ user_id: user.user_id, full_name: user.full_name, email: user.email, phone: user.phone, role: user.role }] : []);
        }
        if (q.startsWith("select distinct d.department_name")) {
            const staffId = Number(values[0]);
            const departments = [...assignments.values()].flatMap(rows => rows).filter((assignment, index, all) => {
                if (assignment.assigned_to !== staffId) return false;
                const latest = all.filter(item => item.complaint_id === assignment.complaint_id).at(-1);
                return latest === assignment;
            });
            return wrapped(departments.length ? [{ department_name: "Public Works" }] : []);
        }
        if (q.startsWith("select c.complaint_id") && q.includes("current_assignment.assigned_to = ?")) {
            const staffId = Number(values[0]);
            const rows = [...records.values()].filter(row => (assignments.get(row.complaint_id) || []).at(-1)?.assigned_to === staffId).map(row => ({
                ...row, source_photo_path: row.image_path, has_source_photo: Boolean(row.image_path), category_name: "Roads",
                area_name: "Ward 2", city: "Sample City", state: "Sample State", department_name: "Public Works",
                assigned_at: new Date("2026-12-02T09:00:00Z")
            }));
            if (q.includes("where c.complaint_id = ?")) {
                const row = records.get(Number(values[0]));
                if (!row || (assignments.get(row.complaint_id) || []).at(-1)?.assigned_to !== Number(values[1])) return wrapped([]);
                const { user_id: _citizenId, ...safeRow } = row;
                return wrapped([{ ...safeRow, source_photo_path: row.image_path, citizen_name: people.get(row.user_id)?.full_name, category_name: "Roads", area_name: "Ward 2", city: "Sample City", state: "Sample State", department_name: "Public Works", assigned_at: new Date() }]);
            }
            return wrapped(rows);
        }
        if (q.startsWith("select c.complaint_id") && q.includes("where c.user_id = ?")) {
            return wrapped([...records.values()].filter(row => row.user_id === Number(values[0])).map(row => ({
                complaint_id: row.complaint_id, title: row.title, status: row.status, created_at: row.created_at,
                category_name: "Roads", area_name: "Ward 2", city: "Sample City", state: "Sample State"
            })));
        }
        if (q.startsWith("select complaint_id, photo_id, photo_type from complaint_photos where complaint_id in")) {
            const ids = values[0].map(Number);
            return wrapped(ids.flatMap(id => complaintPhotos.get(id) || []));
        }
        if (q.startsWith("select photo_id, photo_type, uploaded_by, uploaded_at from complaint_photos")) {
            return wrapped(complaintPhotos.get(Number(values[0])) || []);
        }
        if (q.startsWith("select file_path, photo_type from complaint_photos where photo_id")) {
            const [photoId, complaintId] = values.map(Number);
            const photo = (complaintPhotos.get(complaintId) || []).find(item => item.photo_id === photoId);
            return wrapped(photo ? [{ file_path: photo.file_path, photo_type: photo.photo_type }] : []);
        }
        if (q.startsWith("select user_id from complaints where complaint_id")) {
            const row = records.get(Number(values[0]));
            return wrapped(row ? [{ user_id: row.user_id }] : []);
        }
        if (q.startsWith("select image_path from complaints where complaint_id")) {
            const row = records.get(Number(values[0]));
            return wrapped(row ? [{ image_path: row.image_path }] : []);
        }
        if (q.startsWith("select photo_id, uploaded_by, uploaded_at from complaint_photos")) return wrapped(complaintPhotos.get(Number(values[0])) || []);
        if (q.startsWith("select p.file_path")) {
            const [photoId, complaintId, staffId] = values.map(Number);
            const assigned = (assignments.get(complaintId) || []).at(-1)?.assigned_to === staffId;
            const photo = (complaintPhotos.get(complaintId) || []).find(item => item.photo_id === photoId);
            return wrapped(assigned && photo ? [{ file_path: photo.file_path, photo_type: photo.photo_type }] : []);
        }
        if (q.startsWith("select c.image_path")) {
            const [complaintId, staffId] = values.map(Number);
            const row = records.get(complaintId);
            return wrapped(row && (assignments.get(complaintId) || []).at(-1)?.assigned_to === staffId ? [{ image_path: row.image_path }] : []);
        }
        if (q.startsWith("select c.complaint_id") && q.includes("from complaints c") && !q.includes("where c.complaint_id = ?")) {
            return wrapped([...records.values()].map(row => ({
                ...row, full_name: people.get(row.user_id)?.full_name || "Citizen One", category_name: "Roads",
                area_name: "Ward 2", city: "Sample City", state: "Sample State", department_name: null, assigned_staff: null
            })).sort((a, b) => b.complaint_id - a.complaint_id));
        }
        if (q.startsWith("select c.complaint_id") && q.includes("where c.complaint_id = ?")) {
            const row = records.get(Number(values[0]));
            if (!row) return wrapped([]);
            return wrapped([{
                ...row, category_name: "Roads", area_name: "Ward 2", city: "Sample City", state: "Sample State",
                department_name: (assignments.get(row.complaint_id) || []).length ? "Public Works" : null,
                assigned_staff: (assignments.get(row.complaint_id) || []).at(-1)?.assigned_to === 3 ? "Staff One" : null
            }]);
        }
        if (q.startsWith("select h.previous_status")) return wrapped((histories.get(Number(values[0])) || []).map(toHistoryRow));
        if (q.startsWith("select category_id, category_name")) return wrapped([{ category_id: 1, category_name: "Roads" }]);
        if (q.startsWith("select distinct state, city")) return wrapped([{ state: "Sample State", city: "Sample City" }]);
        if (q.startsWith("select department_id, department_name from departments")) return wrapped([...departmentRows.values()]);
        if (q.startsWith("select department_id from departments where lower(department_name) = lower(?)")) {
            const found = [...departmentRows.values()].find(row => row.department_name.toLowerCase() === String(values[0]).toLowerCase());
            return wrapped(found ? [{ department_id: found.department_id }] : []);
        }
        if (q.startsWith("insert into departments (department_name) values (?)")) {
            const row = { department_id: nextDepartmentId++, department_name: values[0] };
            departmentRows.set(row.department_id, row);
            return [{ insertId: row.department_id }, []];
        }
        if (q.startsWith("select user_id, full_name, email, phone, role from users where role = 'staff'")) {
            return wrapped([...people.values()].filter(user => user.role === "STAFF").map(user => ({ user_id: user.user_id, full_name: user.full_name, email: user.email || `staff${user.user_id}@example.test`, phone: user.phone || "1234567890", role: user.role })));
        }
        if (q.startsWith("select user_id from users where lower(email) = ?")) {
            const existing = [...people.values()].find(user => user.email?.toLowerCase() === values[0]);
            return wrapped(existing ? [{ user_id: existing.user_id }] : []);
        }
        if (q.startsWith("insert into users")) {
            if (q.includes("'citizen'")) {
                const user = { user_id: nextCitizenId++, full_name: values[0], email: values[1], password: values[2], phone: values[3], role: "CITIZEN" };
                people.set(user.user_id, user);
                return [{ insertId: user.user_id }, []];
            }
            const user = { user_id: nextStaffId++, full_name: values[0], email: values[1], phone: values[3], role: "STAFF" };
            people.set(user.user_id, user);
            staffPasswords.set(user.user_id, values[2]);
            return [{ insertId: user.user_id }, []];
        }
        if (q.startsWith("update users set password")) {
            const userId = Number(values[1]);
            if (people.get(userId)?.role !== "STAFF") return [{ affectedRows: 0 }, []];
            staffPasswords.set(userId, values[0]);
            return [{ affectedRows: 1 }, []];
        }
        throw new Error(`Unexpected fake DB query: ${q}`);
    }
};

const mysql = require("mysql2/promise");
mysql.createPool = () => pool;
const app = require("../server");
const server = app.listen(0);
const baseUrl = `http://127.0.0.1:${server.address().port}`;

function token(user_id, role) {
    return jwt.sign({ user_id, role }, process.env.JWT_SECRET, { expiresIn: "1h" });
}

async function request(path, user, options = {}) {
    const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
    return fetch(`${baseUrl}${path}`, {
        ...options,
        body: options.body ? multipart ? options.body : JSON.stringify(options.body) : undefined,
        headers: { ...(options.body && !multipart ? { "Content-Type": "application/json" } : {}), Cookie: `token=${token(user.id, user.role)}`, ...(options.headers || {}) }
    });
}

const validPngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/gWQAAAAASUVORK5CYII=", "base64");
const validJpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
const validWebpBytes = Buffer.from("52494646000000005745425000000000", "hex");
function complaintForm(title, photoBuffers = [], mapLocation = null) {
    const form = new FormData();
    form.set("title", title);
    form.set("description", "Test complaint description");
    form.set("category_id", "1");
    form.set("area_id", "2");
    if (mapLocation) {
        form.set("latitude", String(mapLocation.latitude));
        form.set("longitude", String(mapLocation.longitude));
        form.set("location_address", mapLocation.address);
    }
    photoBuffers.forEach((buffer, index) => {
        const mime = buffer[0] === 0xff ? "image/jpeg" : buffer.toString("ascii", 0, 4) === "RIFF" ? "image/webp" : "image/png";
        form.append("photos", new Blob([buffer], { type: mime }), index === 0 ? "../../untrusted.png" : `photo-${index}.${mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png"}`);
    });
    return form;
}
function photoUploadForm(photoBuffers) {
    const form = new FormData();
    photoBuffers.forEach((buffer, index) => form.append("photos", new Blob([buffer], { type: "image/png" }), `completion-${index}.png`));
    return form;
}

test("full complaint tracking API workflow records and protects history", async (t) => {
    let outsideMarker;
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await fs.rm(process.env.CIVIC_UPLOADS_DIR, { recursive: true, force: true });
        if (outsideMarker) await fs.rm(outsideMarker, { force: true });
    });
    const citizen = { id: 1, role: "CITIZEN" };
    const admin = { id: 2, role: "ADMIN" };
    const staff = { id: 3, role: "STAFF" };
    const otherStaff = { id: 5, role: "STAFF" };
    const otherCitizen = { id: 4, role: "CITIZEN" };

    let response = await fetch(`${baseUrl}/api/db-test`);
    let publicHealth = await response.json();
    assert.equal(response.status, 200);
    assert.equal("database" in publicHealth, false, "health checks do not reveal the configured database name");
    response = await request("/api/db-test", citizen, { headers: { Origin: process.env.FRONTEND_URL } });
    assert.equal(response.headers.get("access-control-allow-origin"), process.env.FRONTEND_URL, "configured frontend origins receive credentialed CORS access");
    response = await request("/api/db-test", citizen, { headers: { Origin: "http://localhost:5173" } });
    assert.equal(response.headers.get("access-control-allow-origin"), "http://localhost:5173", "localhost frontend works when the configured origin uses the equivalent 127.0.0.1 host and port");
    response = await request("/api/admin/complaints", citizen, { headers: { Origin: "https://attacker.example" } });
    assert.equal(response.status, 403, "unlisted browser origins are rejected");
    response = await request("/api/auth/register", citizen, { method: "POST", body: { full_name: "New Citizen", email: "  new.citizen@example.test ", phone: "3333333333", password: "NewCitizenPassword123!" } });
    const registration = await response.json();
    assert.equal(response.status, 201);
    assert.equal("password" in registration, false);
    assert.ok(people.get(registration.user_id).password.startsWith("$2"), "registered passwords are bcrypt hashes");
    response = await request("/api/auth/register", citizen, { method: "POST", body: { full_name: "Duplicate", email: "new.citizen@example.test", phone: "3333333333", password: "NewCitizenPassword123!" } });
    assert.equal(response.status, 409, "duplicate registrations are rejected");
    response = await request("/api/auth/login", citizen, { method: "POST", body: { email: "new.citizen@example.test", password: "incorrect" } });
    assert.equal(response.status, 401, "incorrect citizen passwords are rejected");
    response = await request("/api/auth/login", citizen, { method: "POST", body: { email: "NEW.CITIZEN@example.test", password: "NewCitizenPassword123!" } });
    const citizenLogin = await response.json();
    const citizenCookie = response.headers.get("set-cookie") || "";
    assert.equal(response.status, 200);
    assert.match(citizenCookie, /HttpOnly/i);
    assert.match(citizenCookie, /SameSite=Lax/i);
    assert.match(citizenCookie, /Max-Age=7200/i);
    assert.equal("password" in citizenLogin.user, false);
    response = await request("/api/citizen/profile", citizen, { headers: { Cookie: citizenCookie.split(";")[0] } });
    assert.equal(response.status, 200, "the HttpOnly JWT cookie authenticates a protected citizen request");
    response = await request("/api/auth/admin-login", admin, { method: "POST", body: { email: "citizen@example.test", password: "CurrentPassword123!" } });
    assert.equal(response.status, 401, "admin login does not reveal whether another role owns an email address");
    response = await request("/api/auth/admin-login", admin, { method: "POST", body: { email: "admin@example.test", password: "AdminSecurePassword123!" } });
    assert.equal(response.status, 200, "admin login accepts the seeded admin account");
    assert.match(response.headers.get("set-cookie") || "", /HttpOnly/i);
    response = await request("/api/auth/staff-login", staff, { method: "POST", body: { email: "staff1@example.test", password: "StaffOneSecurePassword123!" } });
    assert.equal(response.status, 200, "staff login accepts the seeded staff account");
    assert.match(response.headers.get("set-cookie") || "", /HttpOnly/i);
    response = await request("/api/auth/staff-login", staff, { method: "POST", body: { email: "staff2@example.test", password: "StaffTwoSecurePassword123!" } });
    assert.equal(response.status, 200, "the second staff account can authenticate independently");
    const wrongAlgorithm = jwt.sign({ user_id: 1, role: "CITIZEN" }, process.env.JWT_SECRET, { algorithm: "HS384", expiresIn: "1h" });
    response = await request("/api/citizen/profile", citizen, { headers: { Cookie: `token=${wrongAlgorithm}` } });
    assert.equal(response.status, 401, "JWT verification rejects algorithms other than HS256");
    const invalidRole = jwt.sign({ user_id: 1, role: "OWNER" }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
    response = await request("/api/citizen/profile", citizen, { headers: { Cookie: `token=${invalidRole}` } });
    assert.equal(response.status, 401, "JWT verification rejects unknown roles");
    response = await fetch(`${baseUrl}/api/admin/complaints`);
    assert.equal(response.status, 401, "protected APIs reject requests without a cookie");
    response = await fetch(`${baseUrl}/api/complaints/my`);
    assert.equal(response.status, 401, "the My Complaints API requires a login session");
    response = await request("/api/complaints/my", staff);
    assert.equal(response.status, 403, "the citizen complaints page API requires a citizen role");
    response = await request("/api/complaints/999", staff);
    assert.equal(response.status, 403, "staff cannot use citizen complaint details routes");

    const created = await request("/api/complaints", citizen, { method: "POST", body: complaintForm("Broken streetlight", [validPngBytes]) });
    assert.equal(created.status, 201);
    const first = await created.json();
    assert.equal(first.complaint_id, 100);
    assert.equal(first.status, "SUBMITTED");

    const createdSecond = await request("/api/complaints", citizen, { method: "POST", body: complaintForm("Pothole", [validPngBytes, validJpegBytes, validWebpBytes], { latitude: 12.9716, longitude: 77.5946, address: "Bengaluru, Karnataka" }) });
    assert.equal((await createdSecond.json()).complaint_id, 101, "IDs are unique and generated by the database contract");
    assert.equal(complaintPhotos.get(100).length, 1, "one citizen photo is stored");
    assert.equal(complaintPhotos.get(101).length, 3, "multiple JPEG, PNG, and WebP citizen photos are stored");
    assert.ok(complaintPhotos.get(100)[0].file_path.startsWith("complaints/100/"));
    assert.ok(!complaintPhotos.get(100)[0].file_path.includes("untrusted"), "original filenames are ignored");

    response = undefined;
    const unsupported = new FormData();
    unsupported.set("title", "Unsupported photo");
    unsupported.set("description", "Test");
    unsupported.set("category_id", "1");
    unsupported.set("area_id", "2");
    unsupported.append("photos", new Blob(["not an image"], { type: "application/pdf" }), "note.pdf");
    response = await request("/api/complaints", citizen, { method: "POST", body: unsupported });
    assert.equal(response.status, 415, "unsupported media types are rejected");

    const oversized = complaintForm("Oversized photo");
    oversized.append("photos", new Blob([Buffer.alloc(2 * 1024 * 1024 + 1)], { type: "image/png" }), "large.png");
    response = await request("/api/complaints", citizen, { method: "POST", body: oversized });
    assert.equal(response.status, 413, "oversized files are rejected");

    const tooMany = complaintForm("Too many photos", Array(5).fill(validPngBytes));
    response = await request("/api/complaints", citizen, { method: "POST", body: tooMany });
    assert.equal(response.status, 400, "more than four files are rejected");

    response = await request("/api/complaints", staff, { method: "POST", body: complaintForm("Staff upload attempt", [validPngBytes]) });
    assert.equal(response.status, 403, "staff cannot submit citizen complaints or upload citizen photos");
    response = await fetch(`${baseUrl}/api/complaints`, { method: "POST", body: complaintForm("Unauthenticated upload", [validPngBytes]) });
    assert.equal(response.status, 401, "uploads require authentication before Multer processes file data");

    const spoofed = complaintForm("Spoofed image", [Buffer.from("not a png")]);
    response = await request("/api/complaints", citizen, { method: "POST", body: spoofed });
    assert.equal(response.status, 415, "file signatures are checked in addition to client MIME types");

    response = await request("/api/complaints/my", citizen);
    assert.equal(response.status, 200);
    const myComplaints = await response.json();
    assert.equal(myComplaints.complaints.length, 2);
    assert.equal(myComplaints.complaints[0].photos.length, 1);
    response = await request("/api/complaints/100/photos/1", citizen);
    assert.equal(response.status, 200, "citizen can retrieve their uploaded complaint photo");
    assert.match(response.headers.get("content-type"), /image\/png/);
    response = await request("/api/complaints/100/photos/1", otherCitizen);
    assert.equal(response.status, 404, "another citizen cannot retrieve complaint photos");
    response = await request("/api/complaints/100/photos/1", admin);
    assert.equal(response.status, 200, "admin can retrieve complaint photos");
    const validPhotoPath = complaintPhotos.get(100)[0].file_path;
    outsideMarker = path.join(path.dirname(process.env.CIVIC_UPLOADS_DIR), `civicconnect-outside-photo-${process.pid}.txt`);
    await fs.writeFile(outsideMarker, "test marker only");
    complaintPhotos.get(100)[0].file_path = `../${path.basename(outsideMarker)}`;
    response = await request("/api/complaints/100/photos/1", citizen);
    assert.equal(response.status, 404, "stored photo paths cannot escape the uploads root");
    complaintPhotos.get(100)[0].file_path = validPhotoPath;
    await fs.rm(outsideMarker, { force: true });
    response = await request(`/api/complaints/${first.complaint_id}`, otherCitizen);
    assert.equal(response.status, 404, "citizens cannot view someone else's complaint");

    response = await request(`/api/admin/complaints/${first.complaint_id}/status`, admin, { method: "PATCH", body: { status: "UNDER REVIEW", remarks: "Verified" } });
    assert.equal(response.status, 200);
    response = await request(`/api/admin/complaints/${first.complaint_id}/assign`, admin, { method: "POST", body: { department_id: 7, assigned_to: 3 } });
    assert.equal(response.status, 200);
    response = await request(`/api/staff/complaints/${first.complaint_id}/status`, otherStaff, { method: "PATCH", body: { status: "IN PROGRESS" } });
    assert.equal(response.status, 403, "a staff member cannot update a complaint assigned to another staff member");

    response = await request(`/api/staff/complaints/${first.complaint_id}/status`, staff, { method: "PATCH", body: { status: "IN PROGRESS", remarks: "Crew dispatched" } });
    assert.equal(response.status, 200);
    response = await request(`/api/staff/complaints/${first.complaint_id}/status`, staff, { method: "PATCH", body: { status: "RESOLVED", remarks: "Light repaired" } });
    assert.equal(response.status, 200);
    response = await request(`/api/complaints/${first.complaint_id}/feedback`, otherCitizen, { method: "PUT", body: { rating: 5, comments: "Unauthorized" } });
    assert.equal(response.status, 404, "citizens can only give feedback on their own complaints");
    response = await request(`/api/complaints/${first.complaint_id}/feedback`, admin, { method: "PUT", body: { rating: 5, comments: "Admin" } });
    assert.equal(response.status, 403, "admin cannot submit citizen feedback");
    response = await request(`/api/complaints/${first.complaint_id}/feedback`, citizen, { method: "PUT", body: { rating: 6, comments: "Out of range" } });
    assert.equal(response.status, 400, "ratings are validated");
    response = await request(`/api/complaints/${first.complaint_id}/feedback`, citizen, { method: "PUT", body: { rating: 5, comments: "Issue resolved quickly" } });
    assert.equal(response.status, 200);
    response = await request(`/api/complaints/${first.complaint_id}/feedback`, citizen, { method: "PUT", body: { rating: 4, comments: "Updated feedback" } });
    assert.equal(response.status, 200, "citizen can edit submitted feedback");
    response = await request(`/api/complaints/${first.complaint_id}`, citizen);
    assert.equal((await response.json()).complaint.feedback.rating, 4, "saved feedback appears in complaint details");
    feedbackTableAvailable = false;
    response = await request(`/api/complaints/${first.complaint_id}`, citizen);
    const detailsWithoutFeedbackSchema = await response.json();
    assert.equal(response.status, 200, "missing optional feedback storage does not break complaint details or history");
    assert.equal(detailsWithoutFeedbackSchema.complaint.feedback_unavailable, true);
    assert.ok(detailsWithoutFeedbackSchema.complaint.history.length > 0);
    feedbackTableAvailable = true;
    response = await request(`/api/staff/complaints/${first.complaint_id}/status`, staff, { method: "PATCH", body: { status: "SUBMITTED" } });
    assert.equal(response.status, 409, "invalid transitions are rejected");

    response = await request(`/api/complaints/${first.complaint_id}`, citizen);
    assert.equal(response.status, 200);
    let detail = (await response.json()).complaint;
    assert.equal(detail.status, "RESOLVED");
    assert.deepEqual(detail.history.map(event => event.new_status), ["SUBMITTED", "UNDER REVIEW", "ASSIGNED", "IN PROGRESS", "RESOLVED"]);
    assert.equal(detail.history[2].previous_status, "UNDER REVIEW");
    assert.equal(detail.history[3].remarks, "Crew dispatched");
    assert.equal(detail.history[3].updated_by, 3);
    assert.ok(detail.history.every(event => event.timestamp));

    response = await request(`/api/complaints/${first.complaint_id}`, admin);
    assert.equal(response.status, 200, "admins can view complete history for any complaint");

    const rejectedResponse = await request("/api/complaints", citizen, { method: "POST", body: { title: "Illegal dumping", description: "Waste in park", category_id: 1, area_id: 2 } });
    const rejectedId = (await rejectedResponse.json()).complaint_id;
    response = await request(`/api/admin/complaints/${rejectedId}/status`, admin, { method: "PATCH", body: { status: "REJECTED" } });
    assert.equal(response.status, 400, "rejection requires an explanation");
    response = await request(`/api/admin/complaints/${rejectedId}/status`, admin, { method: "PATCH", body: { status: "REJECTED", remarks: "Outside municipal jurisdiction" } });
    assert.equal(response.status, 200);
    response = await request(`/api/complaints/${rejectedId}`, citizen);
    detail = (await response.json()).complaint;
    assert.equal(detail.rejection_reason, "Outside municipal jurisdiction");
    assert.equal(detail.history.at(-1).new_status, "REJECTED");

    response = await request("/api/admin/complaints/101/status", admin, { method: "PATCH", body: { status: "UNDER REVIEW", remarks: "Verified for works" } });
    assert.equal(response.status, 200);
    response = await request("/api/admin/complaints/101/assign", admin, { method: "POST", body: { department_id: 7, assigned_to: 3 } });
    assert.equal(response.status, 200);
    response = await request("/api/staff/profile", staff);
    const profile = await response.json();
    assert.equal(response.status, 200);
    assert.equal(profile.profile.full_name, "Staff One");
    assert.deepEqual(profile.profile.departments, ["Public Works"]);
    assert.equal("password" in profile.profile, false);
    response = await request("/api/staff/profile", otherStaff);
    assert.equal(response.status, 200);
    response = await request("/api/staff/complaints", staff);
    assert.ok((await response.json()).complaints.some(item => item.complaint_id === 101));
    response = await request("/api/staff/complaints", otherStaff);
    assert.ok(!(await response.json()).complaints.some(item => item.complaint_id === 101));
    response = await request("/api/staff/complaints/101", otherStaff);
    assert.equal(response.status, 404, "another staff user cannot read the assigned complaint");
    response = await request("/api/staff/complaints/101/status", otherStaff, { method: "PATCH", body: { status: "IN PROGRESS" } });
    assert.equal(response.status, 403, "another staff user cannot update its status");
    response = await request("/api/admin/complaints", staff);
    assert.equal(response.status, 403, "staff cannot access admin APIs");

    response = await request("/api/staff/complaints/101/status", staff, { method: "PATCH", body: { status: "IN PROGRESS", remarks: "Work started" } });
    assert.equal(response.status, 200);
    response = await request("/api/staff/complaints/101/status", staff, { method: "PATCH", body: { status: "RESOLVED" } });
    assert.equal(response.status, 400, "resolution requires remarks");
    const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/gWQAAAAASUVORK5CYII=";
    await fs.mkdir(process.env.CIVIC_UPLOADS_DIR, { recursive: true });
    records.get(101).image_path = path.join(process.env.CIVIC_UPLOADS_DIR, "source.png");
    await fs.writeFile(records.get(101).image_path, Buffer.from(tinyPng, "base64"));
    response = await request("/api/staff/complaints/101/source-photo", staff);
    assert.equal(response.status, 200, "assigned staff can view the complaint photo");
    assert.match(response.headers.get("content-type"), /image\/png/);
    response = await request("/api/staff/complaints/101/source-photo", otherStaff);
    assert.equal(response.status, 404);
    response = await request("/api/staff/complaints/101/completion-photos", staff, { method: "POST", body: photoUploadForm([Buffer.from(tinyPng, "base64")]) });
    assert.equal(response.status, 201);
    const photoUpload = await response.json();
    response = await request("/api/staff/complaints/101/completion-photos", staff, { method: "POST", body: { photos: [{ mime_type: "image/png", data: tinyPng }] } });
    assert.equal(response.status, 201, "existing JSON completion-photo clients remain supported");
    response = await request("/api/staff/complaints/101/completion-photos", otherStaff, { method: "POST", body: photoUploadForm([Buffer.from(tinyPng, "base64")]) });
    assert.equal(response.status, 404, "another staff user cannot upload to this complaint");
    response = await request("/api/staff/complaints/101", staff);
    const staffDetail = (await response.json()).complaint;
    assert.equal(response.status, 200);
    assert.equal("user_id" in staffDetail, false, "staff complaint responses do not expose citizen account IDs");
    assert.equal(staffDetail.latitude, 12.9716, "assigned staff can view the saved location coordinates");
    assert.ok(staffDetail.history.some(event => event.remarks === "Work started"));
    assert.equal(staffDetail.completion_photos.length, 2);
    assert.equal(staffDetail.citizen_photos.length, 3);
    response = await request("/api/staff/complaints/101/photos/1", staff);
    assert.equal(response.status, 200, "currently assigned staff can view original citizen photographs");
    response = await request("/api/complaints/101", citizen);
    const citizenDetailWithCompletionPhoto = (await response.json()).complaint;
    assert.equal(citizenDetailWithCompletionPhoto.completion_photos.length, 2, "citizens can see staff completion photos in complaint details");
    response = await request(`/api/complaints/101/photos/${photoUpload.photo_ids[0]}`, admin);
    assert.equal(response.status, 200, "admins can view staff completion photographs too");
    response = await request(`/api/staff/complaints/101/photos/${photoUpload.photo_ids[0]}`, staff);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /image\/png/);
    assert.ok((await response.arrayBuffer()).byteLength > 0);
    response = await request(`/api/staff/complaints/101/photos/${photoUpload.photo_ids[0]}`, otherStaff);
    assert.equal(response.status, 404);
    response = await request("/api/staff/complaints/101/status", staff, { method: "PATCH", body: { status: "RESOLVED", remarks: "Pothole filled and checked" } });
    assert.equal(response.status, 200);
    response = await request("/api/auth/logout", staff, { method: "POST" });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie") || "", /token=;/);
    assert.match(response.headers.get("set-cookie") || "", /HttpOnly/i);
    assert.match(response.headers.get("set-cookie") || "", /SameSite=Lax/i);

    response = await request("/api/admin/complaints", admin);
    const dashboard = await response.json();
    assert.equal(response.status, 200);
    assert.equal(dashboard.complaints.length, 3);
    assert.equal(dashboard.complaints.find(item => item.complaint_id === 101).longitude, 77.5946, "admins can view complaint coordinates");
    assert.deepEqual(dashboard.categories, [{ category_id: 1, category_name: "Roads" }]);
    assert.deepEqual(dashboard.locations, [{ state: "Sample State", city: "Sample City" }]);
    response = await request("/api/admin/complaints", citizen);
    assert.equal(response.status, 403, "existing dashboard API remains admin-only");
    response = await request("/api/admin/complaints", citizen);
    assert.equal(response.status, 403);
    response = await request("/api/admin/departments", citizen);
    assert.equal(response.status, 403);
    response = await request("/api/admin/departments", admin);
    assert.equal(response.status, 200);
    response = await request("/api/admin/departments", citizen, { method: "POST", body: { department_name: "Water Services" } });
    assert.equal(response.status, 403, "only admins may create departments");
    response = await request("/api/admin/departments", admin, { method: "POST", body: { department_name: "  Water Services  " } });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).department.department_name, "Water Services");
    response = await request("/api/admin/departments", admin, { method: "POST", body: { department_name: "water services" } });
    assert.equal(response.status, 409, "department names are checked for duplicates without case sensitivity");
    response = await request("/api/admin/departments", admin, { method: "POST", body: { department_name: " " } });
    assert.equal(response.status, 400, "empty department names are rejected");
    response = await request("/api/admin/feedback", admin);
    const feedback = await response.json();
    assert.equal(response.status, 200);
    assert.equal(feedback.feedback[0].complaint_id, first.complaint_id);
    assert.equal(feedback.feedback[0].citizen_name, "Citizen One");
    assert.equal(feedback.feedback[0].rating, 4);
    assert.equal(feedback.feedback[0].comment, "Updated feedback");
    assert.equal("password" in feedback.feedback[0], false);
    response = await request("/api/admin/feedback", citizen);
    assert.equal(response.status, 403);

    response = await request("/api/citizen/profile", citizen);
    const citizenProfile = await response.json();
    assert.equal(response.status, 200);
    assert.equal(citizenProfile.profile.email, "citizen@example.test");
    assert.equal("password" in citizenProfile.profile, false);
    response = await request("/api/citizen/profile", admin);
    assert.equal(response.status, 403);
    response = await request("/api/citizen/profile", citizen, { method: "PATCH", body: { full_name: "Citizen Updated", phone: "9876543210" } });
    assert.equal(response.status, 200);
    response = await request("/api/citizen/password", citizen, { method: "PATCH", body: { current_password: "wrong", new_password: "NewSecurePassword123!" } });
    assert.equal(response.status, 400);
    response = await request("/api/citizen/password", citizen, { method: "PATCH", body: { current_password: "CurrentPassword123!", new_password: "NewSecurePassword123!" } });
    assert.equal(response.status, 200);
    assert.equal(await bcrypt.compare("NewSecurePassword123!", people.get(1).password), true);

    response = await request("/api/admin/staff", citizen);
    assert.equal(response.status, 403);
    response = await request("/api/admin/staff", admin);
    const staffList = await response.json();
    assert.equal(response.status, 200);
    assert.ok(staffList.staff.every(person => !Object.keys(person).some(key => /password|hash|credential/i.test(key))));

    response = await request("/api/admin/staff", admin, { method: "POST", body: { full_name: "New Staff", email: "new.staff@example.test", phone: "1234567890", password: "LongSecurePassword123!" } });
    const createdStaff = await response.json();
    assert.equal(response.status, 201);
    assert.equal(createdStaff.staff.role, "STAFF");
    assert.equal("password" in createdStaff.staff, false);
    assert.ok(staffPasswords.get(createdStaff.staff.user_id).startsWith("$2"), "stored staff password is bcrypt hashed");
    response = await request("/api/admin/staff", citizen, { method: "POST", body: { full_name: "Forbidden", email: "forbidden@example.test", phone: "1234567890", password: "LongSecurePassword123!" } });
    assert.equal(response.status, 403);
    response = await request("/api/admin/staff", admin, { method: "POST", body: { full_name: "Duplicate", email: "NEW.STAFF@example.test", phone: "1234567890", password: "LongSecurePassword123!" } });
    assert.equal(response.status, 409);

    response = await request(`/api/admin/staff/${createdStaff.staff.user_id}/password`, admin, { method: "PATCH", body: { password: "AnotherSecurePassword123!" } });
    assert.equal(response.status, 200);
    assert.ok(staffPasswords.get(createdStaff.staff.user_id).startsWith("$2"));
    response = await request(`/api/admin/staff/${createdStaff.staff.user_id}/password`, citizen, { method: "PATCH", body: { password: "AnotherSecurePassword123!" } });
    assert.equal(response.status, 403);

    const loggedInCookie = citizenCookie.split(";")[0];
    response = await request("/api/complaints", citizen, { method: "POST", headers: { Cookie: loggedInCookie }, body: complaintForm("Complaint submitted with the login session") });
    assert.equal(response.status, 201, "the login cookie remains valid on the Report a Complaint API");
    const sessionComplaint = await response.json();
    response = await request("/api/complaints/my", citizen, { headers: { Cookie: loggedInCookie } });
    assert.equal(response.status, 200, "the same login cookie opens the My Complaints API without another login");
    const sessionComplaintList = await response.json();
    assert.ok(sessionComplaintList.complaints.some(complaint => complaint.complaint_id === sessionComplaint.complaint_id));

    response = await request("/api/complaints", citizen, {
        method: "POST",
        body: complaintForm("Complaint with exact map pin", [], { latitude: 12.9716, longitude: 77.5946, address: "Bengaluru, Karnataka" })
    });
    assert.equal(response.status, 201);
    const mappedComplaint = await response.json();
    assert.equal(records.get(mappedComplaint.complaint_id).latitude, 12.9716);
    assert.equal(records.get(mappedComplaint.complaint_id).longitude, 77.5946);
    assert.equal(records.get(mappedComplaint.complaint_id).location_address, "Bengaluru, Karnataka");
    response = await request(`/api/complaints/${mappedComplaint.complaint_id}`, citizen);
    const mappedDetails = await response.json();
    assert.equal(response.status, 200);
    assert.equal(mappedDetails.complaint.latitude, 12.9716);
    assert.equal(mappedDetails.complaint.location_address, "Bengaluru, Karnataka");
    response = await request("/api/complaints", citizen, { method: "POST", body: { title: "Bad map pin", description: "Invalid coordinates", category_id: 1, area_id: 2, latitude: 95, longitude: 181 } });
    assert.equal(response.status, 400, "out of range map coordinates are rejected");
    response = await request("/api/complaints/100", citizen);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).complaint.latitude, null, "older complaints without coordinates still load");

    for (let attempt = 0; attempt < 10; attempt += 1) {
        response = await request("/api/auth/login", citizen, { method: "POST", body: { email: "no-such-account@example.test", password: "not-the-password" } });
        assert.equal(response.status, 401);
    }
    response = await request("/api/auth/login", citizen, { method: "POST", body: { email: "no-such-account@example.test", password: "not-the-password" } });
    assert.equal(response.status, 429, "repeated sign-in attempts are throttled");
    assert.ok(Number(response.headers.get("retry-after")) > 0);
});
