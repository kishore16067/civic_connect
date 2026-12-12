const DEFAULT_BASE_URL = "https://india-lgd-index-api.vercel.app/v1";
const CACHE_TTL_MS = 60 * 60 * 1000;

function createLocationDirectory({
    baseUrl = process.env.CIVIC_LOCATION_API_URL || DEFAULT_BASE_URL,
    fetchImpl = globalThis.fetch,
    now = Date.now
} = {}) {
    const cache = new Map();

    async function load(pathname, params = {}) {
        const url = new URL(`${baseUrl.replace(/\/$/, "")}/${pathname}`);
        Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
        const key = url.toString();
        const cached = cache.get(key);
        if (cached && cached.expiresAt > now()) return cached.value;

        let response;
        try {
            response = await fetchImpl(url, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
        } catch {
            if (cached) return cached.value;
            throw Object.assign(new Error("The official location directory is temporarily unavailable. Please try again."), { status: 503 });
        }
        let payload;
        try { payload = await response.json(); } catch { payload = null; }
        if (!response.ok || payload?.success !== true || !Array.isArray(payload.data)) {
            if (cached && (response.status === 429 || response.status >= 500)) return cached.value;
            const invalid = response.status >= 400 && response.status < 500;
            throw Object.assign(new Error(invalid ? (payload?.error?.message || "The selected location is not valid.") : "The official location directory is temporarily unavailable. Please try again."), { status: invalid ? 400 : 503 });
        }
        const value = { data: payload.data, meta: payload.meta || null };
        cache.set(key, { value, expiresAt: now() + CACHE_TTL_MS });
        return value;
    }

    return {
        async states() {
            return load("states");
        },
        async districts(stateCode) {
            return load("districts", { state: stateCode });
        },
        async places(stateCode, districtCode) {
            return load("subdistricts", { state: stateCode, district: districtCode });
        },
        clearCache() { cache.clear(); }
    };
}

function validPlaceName(value) {
    return typeof value === "string" &&
        value.trim().length >= 2 && value.trim().length <= 120 &&
        /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’()\/#&-]*$/u.test(value.trim());
}

async function findOrCreateComplaintArea(db, directory, { stateCode, districtCode, place }) {
    if (typeof stateCode !== "string" || !/^\d{1,4}$/.test(stateCode) ||
        typeof districtCode !== "string" || !/^\d{1,5}$/.test(districtCode) || !validPlaceName(place)) {
        throw Object.assign(new Error("Select a valid State and District and enter a place name (2–120 letters or numbers)"), { status: 400 });
    }
    const { data: states } = await directory.states();
    const state = states.find(item => String(item.code) === stateCode);
    if (!state) throw Object.assign(new Error("Select a valid State or Union Territory"), { status: 400 });
    const { data: districts } = await directory.districts(stateCode);
    const district = districts.find(item => String(item.code) === districtCode);
    if (!district) throw Object.assign(new Error("The selected district does not belong to the selected State"), { status: 400 });

    const cleanPlace = place.trim();
    const [existingAreas] = await db.query(
        "SELECT area_id FROM areas WHERE state = ? AND district = ? AND city = ? ORDER BY area_id LIMIT 1",
        [state.name, district.name, cleanPlace]
    );
    if (existingAreas.length) return existingAreas[0].area_id;
    const [createdArea] = await db.query(
        "INSERT INTO areas (area_name, city, state, district, pincode) VALUES (?, ?, ?, ?, ?)",
        [cleanPlace, cleanPlace, state.name, district.name, ""]
    );
    if (!Number.isSafeInteger(Number(createdArea.insertId)) || Number(createdArea.insertId) <= 0) {
        throw new Error("The database did not return a valid location ID");
    }
    return createdArea.insertId;
}

module.exports = { createLocationDirectory, validPlaceName, findOrCreateComplaintArea };
