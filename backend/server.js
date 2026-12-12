const verifyToken = require("./middleware/auth");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const path = require("node:path");
const fs = require("node:fs/promises");

require("dotenv").config();

const db = require("./db");
const { STATUS, CITIZEN_TIMELINE } = require("./complaint-workflow");
const complaintTracking = require("./complaint-tracking");
const staffTracking = require("./staff-tracking");
const { handleImageUpload, validateImageFiles } = require("./image-uploads");
const { createLocationDirectory, findOrCreateComplaintArea } = require("./location-directory");
const { createGeocoder, validCoordinates } = require("./geocoding");
const locationDirectory = createLocationDirectory();
const geocoder = createGeocoder();
const UPLOADS_ROOT = process.env.CIVIC_UPLOADS_DIR || path.join(__dirname, "uploads");

const app = express();

const SESSION_COOKIE = "token";
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const AUTH_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const AUTH_LIMIT_MAX = 10;
const authAttempts = new Map();

function limitLoginAttempts(req, res, next) {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    if (authAttempts.size > 4096) {
        for (const [address, attempt] of authAttempts) if (now - attempt.startedAt >= AUTH_LIMIT_WINDOW_MS) authAttempts.delete(address);
    }
    let attempt = authAttempts.get(key);
    if (!attempt || now - attempt.startedAt >= AUTH_LIMIT_WINDOW_MS) {
        attempt = { startedAt: now, count: 0 };
        authAttempts.set(key, attempt);
    }
    if (attempt.count >= AUTH_LIMIT_MAX) {
        res.set("Retry-After", String(Math.ceil((AUTH_LIMIT_WINDOW_MS - (now - attempt.startedAt)) / 1000)));
        return res.status(429).json({ message: "Too many sign-in attempts. Try again later." });
    }
    attempt.count += 1;
    req.clearAuthAttemptLimit = () => authAttempts.delete(key);
    next();
}

function issueAuthToken(res, user) {
    const token = jwt.sign(
        { user_id: Number(user.user_id), role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "2h", algorithm: "HS256" }
    );
    res.cookie(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_TTL_MS
    });
}

function requireRole(role) {
    return (req, res, next) => {
        if (req.user?.role !== role) {
            return res.status(403).json({ message: `${role.toLowerCase()} access only` });
        }
        next();
    };
}

function databaseFailureMessage(error, fallback) {
    if (["ER_BAD_FIELD_ERROR", "ER_NO_SUCH_TABLE"].includes(error.code)) {
        return "The CivicConnect database is missing required updates. From the backend folder, run npm run db:migrate:all, then restart the server.";
    }
    if (["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "ECONNRESET", "PROTOCOL_CONNECTION_LOST"].includes(error.code)) {
        return "CivicConnect cannot reach MySQL. Start the MySQL service and verify the database connection settings in backend/.env.";
    }
    return fallback;
}

const allowedOrigins = new Set((process.env.FRONTEND_URL || "").split(",").map(origin => origin.trim()).filter(Boolean));
function isDevelopmentOriginAlias(origin) {
    if (process.env.NODE_ENV === "production") return false;
    const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
    try {
        const requested = new URL(origin);
        if (!localHosts.has(requested.hostname)) return false;
        return [...allowedOrigins].some(value => {
            try {
                const configured = new URL(value);
                return localHosts.has(configured.hostname) && configured.protocol === requested.protocol && configured.port === requested.port;
            } catch { return false; }
        });
    } catch { return false; }
}
app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin) || isDevelopmentOriginAlias(origin)) return callback(null, true);
        return callback(Object.assign(new Error("Origin not allowed"), { code: "CORS_ORIGIN_REJECTED" }));
    },
    credentials: true
}));

app.use(express.json());
app.use(cookieParser());

// Citizen account endpoints expose only public profile fields and complaint counts.
app.get("/api/citizen/profile", verifyToken, requireRole("CITIZEN"), async (req, res) => {
    try {
        const [users] = await db.query("SELECT user_id, full_name, email, phone FROM users WHERE user_id = ? AND role = 'CITIZEN' LIMIT 1", [req.user.user_id]);
        if (!users.length) return res.status(404).json({ message: "Citizen account not found" });
        let createdAt = null;
        try {
            const [columns] = await db.query("SHOW COLUMNS FROM users");
            const dateColumn = columns.find(column => ["created_at", "registered_at", "account_created_at"].includes(column.Field));
            if (dateColumn) {
                const [dates] = await db.query(`SELECT \`${dateColumn.Field}\` AS created_at FROM users WHERE user_id = ?`, [req.user.user_id]);
                createdAt = dates[0]?.created_at || null;
            }
        } catch (error) {
            if (error.code !== "ER_NO_SUCH_TABLE") throw error;
        }
        const [counts] = await db.query(`SELECT COUNT(*) AS total,
            SUM(status = 'SUBMITTED') AS submitted,
            SUM(status = 'IN PROGRESS') AS in_progress,
            SUM(status = 'RESOLVED') AS resolved,
            SUM(status = 'REJECTED') AS rejected,
            SUM(status IN ('SUBMITTED', 'UNDER REVIEW', 'ASSIGNED', 'IN PROGRESS')) AS pending
            FROM complaints WHERE user_id = ?`, [req.user.user_id]);
        res.json({ success: true, profile: { ...users[0], created_at: createdAt }, stats: Object.fromEntries(Object.entries(counts[0] || {}).map(([key, value]) => [key, Number(value) || 0])) });
    } catch (error) {
        console.error("Citizen profile fetch error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load your profile" });
    }
});

app.patch("/api/citizen/profile", verifyToken, requireRole("CITIZEN"), async (req, res) => {
    const fullName = typeof req.body?.full_name === "string" ? req.body.full_name.trim() : "";
    const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
    if (!fullName || fullName.length > 150 || !/^\d{10}$/.test(phone)) return res.status(400).json({ message: "Enter a name (up to 150 characters) and a valid 10-digit phone number" });
    try {
        const [result] = await db.query("UPDATE users SET full_name = ?, phone = ? WHERE user_id = ? AND role = 'CITIZEN'", [fullName, phone, req.user.user_id]);
        if (!result.affectedRows) {
            const [users] = await db.query("SELECT user_id FROM users WHERE user_id = ? AND role = 'CITIZEN' LIMIT 1", [req.user.user_id]);
            if (!users.length) return res.status(404).json({ message: "Citizen account not found" });
        }
        res.json({ success: true, message: "Profile updated" });
    } catch (error) {
        console.error("Citizen profile update error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to update your profile" });
    }
});

app.patch("/api/citizen/password", verifyToken, requireRole("CITIZEN"), async (req, res) => {
    const currentPassword = typeof req.body?.current_password === "string" ? req.body.current_password : "";
    const newPassword = typeof req.body?.new_password === "string" ? req.body.new_password : "";
    if (!currentPassword || newPassword.length < 12 || newPassword.length > 128) return res.status(400).json({ message: "Enter your current password and a new password of 12–128 characters" });
    try {
        const [users] = await db.query("SELECT password FROM users WHERE user_id = ? AND role = 'CITIZEN' LIMIT 1", [req.user.user_id]);
        if (!users.length) return res.status(404).json({ message: "Citizen account not found" });
        if (!await bcrypt.compare(currentPassword, users[0].password)) return res.status(400).json({ message: "Current password is incorrect" });
        const hash = await bcrypt.hash(newPassword, 12);
        await db.query("UPDATE users SET password = ? WHERE user_id = ? AND role = 'CITIZEN'", [hash, req.user.user_id]);
        res.json({ success: true, message: "Password changed successfully" });
    } catch (error) {
        console.error("Citizen password update error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to change your password" });
    }
});

async function sendPrivateImage(res, filePath, errorMessage) {
    try {
        const handle = await fs.open(filePath, "r");
        const header = Buffer.alloc(12);
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        await handle.close();
        const bytes = header.subarray(0, bytesRead);
        let contentType = null;
        if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) contentType = "image/jpeg";
        else if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) contentType = "image/png";
        else if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") contentType = "image/webp";
        if (!contentType) return res.status(415).json({ message: "Stored file is not a supported image" });
        res.set({ "Content-Type": contentType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
        res.sendFile(filePath, error => {
            if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ message: errorMessage });
        });
    } catch (error) {
        if (error.code === "ENOENT") return res.status(404).json({ message: errorMessage });
        console.error("Private image read error:", error.code || "unknown");
        if (!res.headersSent) res.status(500).json({ message: errorMessage });
    }
}

// Home route
app.get("/", (req, res) => {
    res.send("CivicConnect Backend is running!");
});

// Test database connection
app.get("/api/db-test", async (req, res) => {
    try {
        await db.query("SELECT 1 AS connected");

        res.json({
            success: true,
            message: "MySQL connected successfully!"
        });
    } catch (error) {
        console.error("Database health check failed:", error.code || "unknown");
        res.status(500).json({ message: "Database connection failed" });
    }
});

// Get all states
app.get("/api/locations/states", async (req, res) => {
    try {
        const result = await locationDirectory.states();
        // Keep the legacy `state` field for existing clients, while adding the official LGD code.
        res.json(result.data.map(item => ({ state: item.name, code: item.code })));
    } catch (error) {
        console.error("State lookup failed:", error.code || "unknown");
        res.status(error.status || 503).json({ message: error.message || "Unable to fetch states" });
    }
});

app.get("/api/locations/districts", async (req, res) => {
    const stateCode = typeof req.query.state === "string" ? req.query.state : "";
    if (!/^\d{1,4}$/.test(stateCode)) return res.status(400).json({ message: "Select a valid State or Union Territory" });
    try {
        const result = await locationDirectory.districts(stateCode);
        res.json({ data: result.data.map(item => ({ code: item.code, name: item.name })), meta: result.meta });
    } catch (error) {
        console.error("District lookup failed:", error.status || "unknown");
        res.status(error.status || 503).json({ message: error.message || "Unable to fetch districts" });
    }
});

app.get("/api/locations/places", async (req, res) => {
    const stateCode = typeof req.query.state === "string" ? req.query.state : "";
    const districtCode = typeof req.query.district === "string" ? req.query.district : "";
    if (!/^\d{1,4}$/.test(stateCode) || !/^\d{1,5}$/.test(districtCode)) return res.status(400).json({ message: "Select a valid State and District" });
    try {
        const result = await locationDirectory.places(stateCode, districtCode);
        const { data: states } = await locationDirectory.states();
        const state = states.find(item => String(item.code) === stateCode);
        const { data: districts } = await locationDirectory.districts(stateCode);
        const district = districts.find(item => String(item.code) === districtCode);
        if (!state || !district) return res.status(400).json({ message: "The selected district does not belong to the selected State" });
        const [storedPlaces] = await db.query(
            "SELECT DISTINCT area_name, city FROM areas WHERE state = ? AND district = ? ORDER BY city, area_name",
            [state.name, district.name]
        );
        const uniquePlaces = new Map();
        for (const item of [...result.data, ...storedPlaces.map(row => ({ name: row.area_name || row.city }))]) {
            if (typeof item.name === "string" && item.name.trim()) uniquePlaces.set(item.name.trim().toLocaleLowerCase(), { name: item.name.trim() });
        }
        res.json({ data: [...uniquePlaces.values()].sort((a, b) => a.name.localeCompare(b.name)), meta: result.meta });
    } catch (error) {
        console.error("Place lookup failed:", error.status || "unknown");
        res.status(error.status || 503).json({ message: error.message || "Unable to fetch places" });
    }
});

app.get("/api/locations/search", async (req, res) => {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (query.length < 3 || query.length > 160) return res.status(400).json({ message: "Enter an address or place name between 3 and 160 characters" });
    try {
        const results = await geocoder.search(query);
        res.json({ results });
    } catch (error) {
        res.status(error.status || 503).json({ message: error.message || "Map search is unavailable" });
    }
});

app.get("/api/locations/reverse", async (req, res) => {
    const latitude = typeof req.query.lat === "string" ? Number(req.query.lat) : NaN;
    const longitude = typeof req.query.lon === "string" ? Number(req.query.lon) : NaN;
    if (!validCoordinates(latitude, longitude)) return res.status(400).json({ message: "Valid latitude and longitude are required" });
    try {
        const address = await geocoder.reverse(latitude, longitude);
        res.json({ address: typeof address === "string" ? address : null });
    } catch (error) {
        res.status(error.status || 503).json({ message: error.message || "Unable to find an address for this pin" });
    }
});

// Get cities based on selected state
app.get("/api/locations/cities", async (req, res) => {
    try {
        const { state } = req.query;

        if (!state) {
            return res.status(400).json({
                message: "Please select a state"
            });
        }

        const [rows] = await db.query(
            "SELECT DISTINCT city FROM areas WHERE state = ? ORDER BY city",
            [state]
        );

        res.json(rows);
    } catch (error) {
        console.error("City lookup failed:", error.code || "unknown");
        res.status(500).json({ message: "Unable to fetch cities" });
    }
});

// Get localities based on selected city
app.get("/api/locations/areas", async (req, res) => {
    try {
        const { state, city } = req.query;

        if (!state || !city) {
            return res.status(400).json({
                message: "Please select a state and city"
            });
        }

        const [rows] = await db.query(
            `SELECT area_id, area_name, pincode
             FROM areas
             WHERE state = ? AND city = ?
             ORDER BY area_name`,
            [state, city]
        );

        res.json(rows);
    } catch (error) {
        console.error("Area lookup failed:", error.code || "unknown");
        res.status(500).json({ message: "Unable to fetch localities" });
    }
});
// Get complaint statistics
app.get("/api/complaints/stats", async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                COUNT(*) AS total,
                SUM(status = 'RESOLVED') AS resolved,
                SUM(status IN (
                    'SUBMITTED',
                    'UNDER REVIEW',
                    'ASSIGNED',
                    'IN PROGRESS'
                )) AS pending
            FROM complaints
        `);

        res.json({
            success: true,
            total: Number(rows[0].total),
            resolved: Number(rows[0].resolved || 0),
            pending: Number(rows[0].pending || 0)
        });

    } catch (error) {
        console.error("Public complaint statistics failed:", error.code || "unknown");
        res.status(500).json({
            message: "Unable to fetch complaint statistics"
        });
    }
});
// Citizen Registration API
app.post("/api/auth/register", async (req, res) => {
    try {
        const body = req.body || {};
        const full_name = typeof body.full_name === "string" ? body.full_name.trim() : "";
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const phone = typeof body.phone === "string" ? body.phone.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";

        // Validate input
        if (!full_name || !email || !phone || !password) {
            return res.status(400).json({
                message: "All fields are required"
            });
        }

        if (full_name.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
            return res.status(400).json({ message: "Enter a valid name and email address" });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: "Password must contain at least 8 characters"
            });
        }

        if (!/^\d{10}$/.test(phone)) {
            return res.status(400).json({
                message: "Enter a valid 10-digit phone number"
            });
        }

        // Check whether email already exists
        const [existingUser] = await db.query(
            "SELECT user_id FROM users WHERE LOWER(email) = ?",
            [email]
        );

        if (existingUser.length > 0) {
            return res.status(409).json({
                message: "Email is already registered"
            });
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, 12);

        // Insert citizen into database
        const [result] = await db.query(
            `INSERT INTO users
            (full_name, email, password, phone, role)
            VALUES (?, ?, ?, ?, 'CITIZEN')`,
            [full_name, email, hashedPassword, phone]
        );

        res.status(201).json({
            success: true,
            message: "Registration successful!",
            user_id: result.insertId
        });

    } catch (error) {
        console.error("Registration error:", error.code || "unknown");

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ message: "Email is already registered" });
        }

        res.status(500).json({
            message: "Unable to register user"
        });
    }
});

// Citizen Login API
app.post("/api/auth/login", limitLoginAttempts, async (req, res) => {
    try {
        const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        const password = typeof req.body?.password === "string" ? req.body.password : "";

        // Validate input
        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        // Find citizen in database
        const [users] = await db.query(
            `SELECT user_id, full_name, email, password, role
             FROM users
             WHERE email = ? AND role = 'CITIZEN' LIMIT 1`,
            [email]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = users[0];

        // Verify password
        const isPasswordValid = await bcrypt.compare(
            password,
            user.password
        );

        if (!isPasswordValid) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        // Only citizens can use citizen login
        if (user.role !== "CITIZEN") {
            return res.status(403).json({
                message: "Citizen access only"
            });
        }

        // Generate JWT
        req.clearAuthAttemptLimit?.();
        issueAuthToken(res, user);

        res.json({
            success: true,
            message: "Login successful!",
            user: {
                user_id: user.user_id,
                full_name: user.full_name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Login error:", error.code || "unknown");

        res.status(500).json({
            message: databaseFailureMessage(error, "Unable to login")
        });
    }
});
app.post("/api/auth/admin-login", limitLoginAttempts, async (req, res) => {
    try {
        const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        const password = typeof req.body?.password === "string" ? req.body.password : "";

        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        const [users] = await db.query(
            "SELECT user_id, full_name, email, password, role FROM users WHERE email = ? AND role = 'ADMIN' LIMIT 1",
            [email]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = users[0];

        const isMatch = await bcrypt.compare(password, user.password);

        if (!isMatch) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        req.clearAuthAttemptLimit?.();
        issueAuthToken(res, user);

        res.json({
            success: true,
            message: "Admin login successful",
            user: {
                user_id: user.user_id,
                full_name: user.full_name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Admin login error:", error.code || "unknown");
        res.status(500).json({
            message: databaseFailureMessage(error, "Admin login failed")
        });
    }
});
// Staff Login
app.post("/api/auth/staff-login", limitLoginAttempts, async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    try {
        if (!email || !password) {
            return res.status(400).json({ message: "Email and password are required" });
        }
        const [users] = await db.execute(
            "SELECT user_id, full_name, email, password, role FROM users WHERE email = ? LIMIT 1",
            [email]
        );

        if (users.length === 0 || users[0].role !== "STAFF") {
            return res.status(401).json({
                message: "Invalid staff credentials"
            });
        }

        const user = users[0];

        const passwordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatch) {
            return res.status(401).json({
                message: "Invalid staff credentials"
            });
        }

        req.clearAuthAttemptLimit?.();
        issueAuthToken(res, user);

        res.json({
            success: true,
            message: "Staff login successful",
            user: {
                user_id: user.user_id,
                full_name: user.full_name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Staff login error:", error.code || "unknown");

        res.status(500).json({
            message: databaseFailureMessage(error, "Staff login failed")
        });
    }
});

app.post("/api/auth/logout", (req, res) => {
    res.clearCookie(SESSION_COOKIE, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/"
    });
    res.json({ success: true, message: "Logged out successfully" });
});
// Submit a new civic complaint
app.post("/api/complaints", verifyToken, requireRole("CITIZEN"), handleImageUpload, async (req, res) => {
    try {
        const body = req.body || {};
        const title = typeof body.title === "string" ? body.title.trim() : "";
        const description = typeof body.description === "string" ? body.description.trim() : "";
        const categoryId = Number(body.category_id);
        const areaId = Number(body.area_id);
        const rawLatitude = body.latitude;
        const rawLongitude = body.longitude;
        const hasLatitude = rawLatitude !== undefined && rawLatitude !== null && String(rawLatitude).trim() !== "";
        const hasLongitude = rawLongitude !== undefined && rawLongitude !== null && String(rawLongitude).trim() !== "";
        const latitude = hasLatitude ? Number(rawLatitude) : null;
        const longitude = hasLongitude ? Number(rawLongitude) : null;
        const locationAddress = typeof body.location_address === "string" ? body.location_address.trim() : null;

        if (!title || title.length > 180 || !description || description.length > 10000 ||
            !Number.isInteger(categoryId) || categoryId <= 0) {
            return res.status(400).json({
                message: "Enter a title, description, category, and valid location"
            });
        }
        const invalidAddressType = body.location_address !== undefined && body.location_address !== null && typeof body.location_address !== "string";
        if ((hasLatitude !== hasLongitude) || (hasLatitude && !validCoordinates(latitude, longitude)) || invalidAddressType ||
            (locationAddress !== null && (locationAddress.length > 500 || /[\u0000-\u001f\u007f]/.test(locationAddress)))) {
            return res.status(400).json({ message: "Enter valid coordinates and keep the location address under 500 characters" });
        }
        let resolvedAreaId = areaId;
        if (!(Number.isInteger(areaId) && areaId > 0)) {
            const stateCode = typeof body.state_code === "string" ? body.state_code : "";
            const districtCode = typeof body.district_code === "string" ? body.district_code : "";
            const place = typeof body.place === "string" ? body.place.trim() : "";
            try {
                resolvedAreaId = await findOrCreateComplaintArea(db, locationDirectory, { stateCode, districtCode, place });
            } catch (error) {
                if (error.status) return res.status(error.status).json({ message: error.message });
                throw error;
            }
        }
        const photos = validateImageFiles(req.files || []);
        const complaintId = await complaintTracking.createComplaint(db, {
            userId: req.user.user_id,
            title,
            categoryId,
            description,
            areaId: resolvedAreaId,
            latitude,
            longitude,
            locationAddress: locationAddress || null,
            photos,
            uploadsRoot: UPLOADS_ROOT
        });

        res.status(201).json({
            success: true,
            message: "Complaint submitted successfully!",
            complaint_id: complaintId,
            status: STATUS.SUBMITTED
        });

    } catch (error) {
        if (error.status && error.status < 500) return res.status(error.status).json({ message: error.message });
        console.error("Complaint submission error:", error.code || "unknown");

        res.status(500).json({
            message: "Unable to submit complaint"
        });
    }
});
// Get complaints submitted by the logged-in citizen
app.get("/api/complaints/my", verifyToken, requireRole("CITIZEN"), async (req, res) => {
    try {
        const complaints = await complaintTracking.listCitizenComplaints(db, req.user.user_id);
        res.json({
            success: true,
            complaints
        });

    } catch (error) {
        console.error("Fetch complaints error:", error.code || "unknown");

        res.status(500).json({
            message: databaseFailureMessage(error, "Unable to fetch your complaints")
        });
    }
});

// Citizens can read only their own complaint; admins can read any complaint and its full audit history.
app.get("/api/complaints/:id", verifyToken, async (req, res) => {
    if (!["CITIZEN", "ADMIN"].includes(req.user.role)) {
        return res.status(403).json({ message: "Citizen or admin access only" });
    }
    const complaintId = Number(req.params.id);
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0) {
        return res.status(400).json({ message: "Invalid complaint ID" });
    }
    try {
        const complaint = await complaintTracking.getComplaintWithHistory(db, complaintId);
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });
        if (req.user.role !== "ADMIN" && Number(complaint.user_id) !== Number(req.user.user_id)) {
            return res.status(404).json({ message: "Complaint not found" });
        }
        const rejection = complaint.status === STATUS.REJECTED
            ? [...complaint.history].reverse().find((entry) => entry.new_status === STATUS.REJECTED)
            : null;
        let feedbackRows = [];
        let feedbackUnavailable = false;
        try {
            [feedbackRows] = await db.query("SELECT feedback_id, rating, comments, created_at, updated_at FROM complaint_feedback WHERE complaint_id = ? AND user_id = ? LIMIT 1", [complaintId, complaint.user_id]);
        } catch (error) {
            if (error.code !== "ER_NO_SUCH_TABLE") throw error;
            feedbackUnavailable = true;
            console.error("Complaint feedback table is missing; run db:migrate:citizen-feedback");
        }
        res.json({
            success: true,
            complaint: {
                ...complaint,
                is_admin_view: req.user.role === "ADMIN",
                timeline: CITIZEN_TIMELINE,
                rejection_reason: rejection?.remarks || null,
                feedback: feedbackRows[0] || null,
                feedback_unavailable: feedbackUnavailable
            }
        });
    } catch (error) {
        console.error("Complaint detail error:", error.code || "unknown");
        res.status(500).json({ message: databaseFailureMessage(error, "Unable to load complaint details") });
    }
});

app.put("/api/complaints/:id/feedback", verifyToken, requireRole("CITIZEN"), async (req, res) => {
    const complaintId = Number(req.params.id);
    const rating = Number(req.body?.rating);
    const comments = typeof req.body?.comments === "string" ? req.body.comments.trim() : "";
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0) return res.status(400).json({ message: "Invalid complaint ID" });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comments.length > 2000) return res.status(400).json({ message: "Choose a rating from 1 to 5 and keep comments under 2000 characters" });
    try {
        const [owned] = await db.query("SELECT complaint_id, status FROM complaints WHERE complaint_id = ? AND user_id = ? LIMIT 1", [complaintId, req.user.user_id]);
        if (!owned.length) return res.status(404).json({ message: "Complaint not found" });
        if (owned[0].status !== STATUS.RESOLVED) return res.status(409).json({ message: "Feedback is available after a complaint is resolved" });
        await db.query(`INSERT INTO complaint_feedback (complaint_id, user_id, rating, comments)
            VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE rating = VALUES(rating), comments = VALUES(comments), updated_at = CURRENT_TIMESTAMP`, [complaintId, req.user.user_id, rating, comments]);
        res.json({ success: true, message: "Feedback saved" });
    } catch (error) {
        console.error("Complaint feedback save error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to save feedback" });
    }
});

// A citizen may read their own complaint images; admins may read images for audit purposes.
app.get("/api/complaints/:id/photos/:photoId", verifyToken, async (req, res) => {
    const complaintId = Number(req.params.id);
    const photoId = Number(req.params.photoId);
    if (![complaintId, photoId].every(value => Number.isSafeInteger(value) && value > 0)) return res.status(400).json({ message: "Invalid complaint or photo ID" });
    if (!["CITIZEN", "ADMIN"].includes(req.user.role)) return res.status(403).json({ message: "Citizen or admin access only" });
    try {
        const [rows] = await db.query("SELECT user_id FROM complaints WHERE complaint_id = ? LIMIT 1", [complaintId]);
        if (!rows.length || (req.user.role === "CITIZEN" && Number(rows[0].user_id) !== Number(req.user.user_id))) {
            return res.status(404).json({ message: "Photo not found" });
        }
        const filePath = await staffTracking.getCitizenOrAdminPhotoPath(db, { complaintId, photoId, uploadsRoot: UPLOADS_ROOT });
        if (!filePath) return res.status(404).json({ message: "Photo not found" });
        return sendPrivateImage(res, filePath, "Photo could not be loaded");
    } catch (error) {
        console.error("Complaint photo read error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load complaint photo" });
    }
});

app.get("/api/complaints/:id/source-photo", verifyToken, async (req, res) => {
    const complaintId = Number(req.params.id);
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0) return res.status(400).json({ message: "Invalid complaint ID" });
    if (!["CITIZEN", "ADMIN"].includes(req.user.role)) return res.status(403).json({ message: "Citizen or admin access only" });
    try {
        const [rows] = await db.query("SELECT user_id FROM complaints WHERE complaint_id = ? LIMIT 1", [complaintId]);
        if (!rows.length || (req.user.role === "CITIZEN" && Number(rows[0].user_id) !== Number(req.user.user_id))) {
            return res.status(404).json({ message: "Photo not found" });
        }
        const filePath = await staffTracking.getComplaintSourcePhotoPath(db, { complaintId, uploadsRoot: UPLOADS_ROOT, backendRoot: __dirname });
        if (!filePath) return res.status(404).json({ message: "Photo not found" });
        return sendPrivateImage(res, filePath, "Photo could not be loaded");
    } catch (error) {
        console.error("Legacy complaint photo read error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load complaint photo" });
    }
});
// Get all complaints for Admin
app.get("/api/admin/complaints", verifyToken, requireRole("ADMIN"), async (req, res) => {
    try {
        const [complaints] = await db.query(`
            SELECT
                c.complaint_id,
                c.title,
                c.description,
                c.status,
                c.created_at,
                c.latitude,
                c.longitude,
                c.location_address,
                u.full_name,
                cat.category_name,
                a.area_name,
                a.city,
                a.district,
                a.state,
                d.department_name,
                staff.full_name AS assigned_staff
            FROM complaints c
            JOIN users u ON c.user_id = u.user_id
            JOIN categories cat ON c.category_id = cat.category_id
            JOIN areas a ON c.area_id = a.area_id
            LEFT JOIN (
                SELECT complaint_id, MAX(assignment_id) AS assignment_id
                FROM assignments
                GROUP BY complaint_id
            ) latest ON latest.complaint_id = c.complaint_id
            LEFT JOIN assignments ass ON ass.assignment_id = latest.assignment_id
            LEFT JOIN departments d ON d.department_id = ass.department_id
            LEFT JOIN users staff ON staff.user_id = ass.assigned_to
            ORDER BY c.created_at DESC
        `);

        const [categories] = await db.query("SELECT category_id, category_name FROM categories ORDER BY category_name");
        const [locations] = await db.query("SELECT DISTINCT state, city FROM areas ORDER BY state, city");
        res.json({ success: true, complaints, categories, locations });

    } catch (error) {
        console.error("Admin complaints error:", error.code || "unknown");

        res.status(500).json({
            message: databaseFailureMessage(error, "Unable to fetch complaints")
        });
    }
});

// Staff data deliberately excludes password hashes and any authentication fields.
app.get("/api/admin/staff", verifyToken, requireRole("ADMIN"), async (req, res) => {
    try {
        const [staff] = await db.query(
            "SELECT user_id, full_name, email, phone, role FROM users WHERE role = 'STAFF' ORDER BY full_name"
        );
        res.json({ success: true, staff });
    } catch (error) {
        console.error("Staff lookup error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load staff members" });
    }
});

app.post("/api/admin/staff", verifyToken, requireRole("ADMIN"), async (req, res) => {
    const body = req.body || {};
    const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!fullName || fullName.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^\d{10}$/.test(phone) || password.length < 12 || password.length > 128) {
        return res.status(400).json({ message: "Provide a valid name, email, 10-digit phone number, and password of at least 12 characters" });
    }
    try {
        const [existing] = await db.query("SELECT user_id FROM users WHERE LOWER(email) = ?", [email]);
        if (existing.length) return res.status(409).json({ message: "Email is already registered" });
        const passwordHash = await bcrypt.hash(password, 12);
        const [result] = await db.query(
            "INSERT INTO users (full_name, email, password, phone, role) VALUES (?, ?, ?, ?, 'STAFF')",
            [fullName, email, passwordHash, phone]
        );
        res.status(201).json({ success: true, message: "Staff account created", staff: { user_id: result.insertId, full_name: fullName, email, phone, role: "STAFF" } });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Email is already registered" });
        console.error("Staff account creation error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to create staff account" });
    }
});

app.patch("/api/admin/staff/:id/password", verifyToken, requireRole("ADMIN"), async (req, res) => {
    const staffId = Number(req.params.id);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!Number.isSafeInteger(staffId) || staffId <= 0 || password.length < 12 || password.length > 128) {
        return res.status(400).json({ message: "Enter a valid staff ID and a password of at least 12 characters" });
    }
    try {
        const passwordHash = await bcrypt.hash(password, 12);
        const [result] = await db.query("UPDATE users SET password = ? WHERE user_id = ? AND role = 'STAFF'", [passwordHash, staffId]);
        if (!result.affectedRows) return res.status(404).json({ message: "Staff account not found" });
        res.json({ success: true, message: "Staff password updated" });
    } catch (error) {
        console.error("Staff password update error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to update staff password" });
    }
});

app.get("/api/admin/feedback", verifyToken, requireRole("ADMIN"), async (req, res) => {
    try {
        const [feedback] = await db.query(`SELECT f.feedback_id, f.complaint_id, u.full_name AS citizen_name,
            c.title AS complaint_title, f.rating, f.comments AS comment, f.created_at, f.updated_at
            FROM complaint_feedback f JOIN complaints c ON c.complaint_id = f.complaint_id
            JOIN users u ON u.user_id = f.user_id ORDER BY f.updated_at DESC LIMIT 300`);
        res.json({ success: true, configured: true, feedback });
    } catch (error) {
        console.error("Admin feedback lookup error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load citizen feedback" });
    }
});

// Admin: list assignable departments and staff without exposing account credentials.
app.get("/api/admin/departments", verifyToken, requireRole("ADMIN"), async (req, res) => {
    try {
        const [departments] = await db.query(
            "SELECT department_id, department_name FROM departments ORDER BY department_name"
        );
        res.json({ success: true, departments });
    } catch (error) {
        console.error("Department lookup error:", error.code || "unknown");
        res.status(500).json({ message: databaseFailureMessage(error, "Unable to load departments") });
    }
});

app.post("/api/admin/departments", verifyToken, requireRole("ADMIN"), async (req, res) => {
    const departmentName = typeof req.body?.department_name === "string" ? req.body.department_name.trim() : "";
    if (departmentName.length < 2 || departmentName.length > 120 || /[\u0000-\u001f\u007f]/.test(departmentName)) {
        return res.status(400).json({ message: "Enter a department name between 2 and 120 characters" });
    }
    try {
        const [existing] = await db.query(
            "SELECT department_id FROM departments WHERE LOWER(department_name) = LOWER(?) LIMIT 1",
            [departmentName]
        );
        if (existing.length) return res.status(409).json({ message: "That department already exists" });
        const [result] = await db.query("INSERT INTO departments (department_name) VALUES (?)", [departmentName]);
        res.status(201).json({
            success: true,
            message: "Department added",
            department: { department_id: result.insertId, department_name: departmentName }
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "That department already exists" });
        console.error("Department create error:", error.code || "unknown");
        res.status(500).json({ message: databaseFailureMessage(error, "Unable to add department") });
    }
});

// Admin: Update complaint status
app.patch("/api/admin/complaints/:id/status", verifyToken, requireRole("ADMIN"), async (req, res) => {
    const complaintId = Number(req.params.id);
    const body = req.body || {};
    const status = typeof body.status === "string" ? body.status.trim() : "";
    const remarks = typeof body.remarks === "string" ? body.remarks.trim() : "";
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0 || remarks.length > 2000 || !Object.values(STATUS).includes(status)) {
        return res.status(400).json({ message: "Invalid complaint ID or remarks" });
    }
    try {
        const result = await complaintTracking.transitionComplaint(db, {
            complaintId,
            actorId: req.user.user_id,
            role: "ADMIN",
            nextStatus: status,
            remarks
        });
        if (result.error === "not_found") return res.status(404).json({ message: "Complaint not found" });
        if (result.error === "rejection_reason_required") return res.status(400).json({ message: "Enter a reason before rejecting this complaint" });
        if (result.error === "invalid_transition") {
            return res.status(409).json({ message: `Cannot change status from ${result.currentStatus} to ${status}` });
        }
        if (result.error) return res.status(403).json({ message: "You cannot change this complaint status" });
        res.json({ success: true, message: "Complaint status updated successfully", ...result });
    } catch (error) {
        console.error("Status update error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to update complaint status" });
    }
});
// Admin: Assign complaint to a department
app.post("/api/admin/complaints/:id/assign", verifyToken, requireRole("ADMIN"), async (req, res) => {
    const complaintId = Number(req.params.id);
    const body = req.body || {};
    const departmentId = Number(body.department_id);
    const staffId = body.assigned_to === undefined || body.assigned_to === null || body.assigned_to === ""
        ? null
        : Number(body.assigned_to);
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0 || !Number.isSafeInteger(departmentId) || departmentId <= 0 ||
        (staffId !== null && (!Number.isSafeInteger(staffId) || staffId <= 0))) {
        return res.status(400).json({ message: "Valid complaint, department, and optional staff IDs are required" });
    }
    try {
        const result = await complaintTracking.assignComplaint(db, {
            complaintId,
            adminId: req.user.user_id,
            departmentId,
            staffId
        });
        if (result.error === "not_found") return res.status(404).json({ message: "Complaint not found" });
        if (result.error === "invalid_department") return res.status(404).json({ message: "Department not found" });
        if (result.error === "invalid_staff") return res.status(400).json({ message: "Select a valid staff member" });
        if (result.error === "invalid_transition") {
            return res.status(409).json({ message: `Review the complaint before assigning it; current status is ${result.currentStatus}` });
        }
        res.json({ success: true, message: "Complaint assigned successfully", status: result.status });
    } catch (error) {
        console.error("Assignment error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to assign complaint" });
    }
});
// Staff profile exposes identity and assigned department names only.
app.get("/api/staff/profile", verifyToken, requireRole("STAFF"), async (req, res) => {
    try {
        const profile = await staffTracking.getStaffProfile(db, req.user.user_id);
        if (!profile) return res.status(404).json({ message: "Staff profile not found" });
        res.json({ success: true, profile });
    } catch (error) {
        console.error("Staff profile error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load staff profile" });
    }
});

// Staff may read only the latest assignments that still belong to their account.
app.get("/api/staff/complaints", verifyToken, requireRole("STAFF"), async (req, res) => {
    try {
        const complaints = await staffTracking.listAssignedComplaints(db, req.user.user_id);
        res.json({ success: true, complaints });
    } catch (error) {
        console.error("Staff complaints error:", error.code || "unknown");
        res.status(500).json({ message: databaseFailureMessage(error, "Failed to fetch assigned complaints") });
    }
});

app.get("/api/staff/complaints/:id", verifyToken, requireRole("STAFF"), async (req, res) => {
    const complaintId = Number(req.params.id);
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0) return res.status(400).json({ message: "Invalid complaint ID" });
    try {
        const complaint = await staffTracking.getAssignedComplaint(db, complaintId, req.user.user_id);
        if (!complaint) return res.status(404).json({ message: "Assigned complaint not found" });
        res.json({ success: true, complaint });
    } catch (error) {
        console.error("Staff complaint detail error:", error.code || "unknown");
        res.status(500).json({ message: databaseFailureMessage(error, "Unable to load complaint details") });
    }
});

function completionPhotosFromRequest(req) {
    if (req.files?.length) return validateImageFiles(req.files);
    const legacyPhotos = req.body?.photos;
    if (!Array.isArray(legacyPhotos)) return [];
    if (legacyPhotos.length > 4) throw Object.assign(new Error("A complaint can include no more than 4 photographs."), { status: 400 });
    const decoded = legacyPhotos.map(photo => {
        if (typeof photo?.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo.data)) {
            throw Object.assign(new Error("A completion photograph is invalid."), { status: 400 });
        }
        return { buffer: Buffer.from(photo.data, "base64"), mimetype: photo.mime_type };
    });
    return validateImageFiles(decoded);
}

app.post("/api/staff/complaints/:id/completion-photos", verifyToken, requireRole("STAFF"), handleImageUpload, async (req, res) => {
    const complaintId = Number(req.params.id);
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0) return res.status(400).json({ message: "Invalid complaint ID" });
    let photos;
    try {
        // Keep the existing JSON payload usable while the staff UI uses Multer multipart uploads.
        photos = completionPhotosFromRequest(req);
        if (!photos.length) return res.status(400).json({ message: "Choose at least one completion photograph." });
    } catch (error) {
        return res.status(error.status || 400).json({ message: error.message });
    }
    try {
        const result = await staffTracking.saveCompletionPhotos(db, {
            complaintId,
            staffId: req.user.user_id,
            photos,
            uploadsRoot: UPLOADS_ROOT
        });
        if (result.error === "not_assigned") return res.status(404).json({ message: "Assigned complaint not found" });
        if (result.error === "invalid_status") return res.status(409).json({ message: "Completion photos can be added while the complaint is IN PROGRESS" });
        res.status(201).json({ success: true, message: "Completion photos uploaded", photo_ids: result.photoIds });
    } catch (error) {
        console.error("Completion photo upload error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to save completion photos" });
    }
});

app.get("/api/staff/complaints/:id/completion-photos/:photoId", verifyToken, requireRole("STAFF"), async (req, res) => {
    const complaintId = Number(req.params.id);
    const photoId = Number(req.params.photoId);
    if (![complaintId, photoId].every(value => Number.isSafeInteger(value) && value > 0)) return res.status(400).json({ message: "Invalid photo ID" });
    try {
        const filePath = await staffTracking.getCompletionPhotoPath(db, {
            complaintId, photoId, staffId: req.user.user_id, uploadsRoot: UPLOADS_ROOT
        });
        if (!filePath) return res.status(404).json({ message: "Photo not found" });
        return sendPrivateImage(res, filePath, "Photo could not be loaded");
    } catch (error) {
        console.error("Completion photo read error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load photo" });
    }
});

app.get("/api/staff/complaints/:id/photos/:photoId", verifyToken, requireRole("STAFF"), async (req, res) => {
    const complaintId = Number(req.params.id);
    const photoId = Number(req.params.photoId);
    if (![complaintId, photoId].every(value => Number.isSafeInteger(value) && value > 0)) return res.status(400).json({ message: "Invalid complaint or photo ID" });
    try {
        const filePath = await staffTracking.getAssignedPhotoPath(db, { complaintId, photoId, staffId: req.user.user_id, uploadsRoot: UPLOADS_ROOT });
        if (!filePath) return res.status(404).json({ message: "Photo not found" });
        return sendPrivateImage(res, filePath, "Photo could not be loaded");
    } catch (error) {
        console.error("Staff complaint photo read error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load photo" });
    }
});

app.get("/api/staff/complaints/:id/source-photo", verifyToken, requireRole("STAFF"), async (req, res) => {
    const complaintId = Number(req.params.id);
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0) return res.status(400).json({ message: "Invalid complaint ID" });
    try {
        const filePath = await staffTracking.getSourcePhotoPath(db, {
            complaintId, staffId: req.user.user_id, uploadsRoot: UPLOADS_ROOT, backendRoot: __dirname
        });
        if (!filePath) return res.status(404).json({ message: "Complaint photo not found" });
        return sendPrivateImage(res, filePath, "Complaint photo could not be loaded");
    } catch (error) {
        console.error("Source photo read error:", error.code || "unknown");
        res.status(500).json({ message: "Unable to load complaint photo" });
    }
});
// Staff updates the status of an assigned complaint
app.patch("/api/staff/complaints/:id/status", verifyToken, requireRole("STAFF"), async (req, res) => {
    const complaintId = Number(req.params.id);
    const body = req.body || {};
    const status = typeof body.status === "string" ? body.status.trim() : "";
    const remarks = typeof body.remarks === "string" ? body.remarks.trim() : "";
    if (!Number.isSafeInteger(complaintId) || complaintId <= 0 || remarks.length > 2000 || !Object.values(STATUS).includes(status)) {
        return res.status(400).json({ message: "Invalid complaint ID or remarks" });
    }
    if (status === STATUS.RESOLVED && !remarks) {
        return res.status(400).json({ message: "Resolution remarks are required before marking a complaint RESOLVED" });
    }
    try {
        const result = await complaintTracking.transitionComplaint(db, {
            complaintId,
            actorId: req.user.user_id,
            role: "STAFF",
            nextStatus: status,
            remarks
        });
        if (result.error === "not_found") return res.status(404).json({ message: "Complaint not found" });
        if (result.error === "not_assigned") return res.status(403).json({ message: "This complaint is not currently assigned to you" });
        if (result.error === "invalid_transition") {
            return res.status(409).json({ message: `Cannot change status from ${result.currentStatus} to ${status}` });
        }
        if (result.error) return res.status(403).json({ message: "You cannot change this complaint status" });
        res.json({ success: true, message: "Complaint status updated successfully", ...result });
    } catch (error) {
        console.error("Staff status update error:", error.code || "unknown");
        res.status(500).json({ message: "Failed to update complaint status" });
    }
});

app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === "CORS_ORIGIN_REJECTED") return res.status(403).json({ message: "Request origin is not allowed" });
    if (error.type === "entity.too.large") return res.status(413).json({ message: "Request body is too large" });
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    console.error("Unhandled request error:", error.code || "unknown");
    return res.status(status).json({ message: status < 500 ? "Invalid request" : "Internal server error" });
});

// Start the server only when this file is the entry point; exporting the app
// keeps API tests isolated from the production listener.
if (require.main === module) {
    const PORT = process.env.PORT || 5000;
    app.listen(PORT, () => {
        console.log(`CivicConnect server running at http://localhost:${PORT}`);
    });
}

module.exports = app;

