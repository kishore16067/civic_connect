const NOMINATIM_URL = "https://nominatim.openstreetmap.org";

function createGeocoder({ fetchImpl = globalThis.fetch, now = Date.now, minimumIntervalMs = 1000 } = {}) {
    const cache = new Map();
    let queue = Promise.resolve();
    let lastRequestAt = 0;

    function request(path, params, key) {
        const cached = cache.get(key);
        if (cached && cached.expiresAt > now()) return Promise.resolve(cached.value);
        const task = queue.then(async () => {
            const delay = Math.max(0, lastRequestAt + minimumIntervalMs - now());
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            lastRequestAt = now();
            const url = new URL(path, NOMINATIM_URL);
            Object.entries(params).forEach(([name, value]) => url.searchParams.set(name, value));
            let response;
            try {
                response = await fetchImpl(url, {
                    headers: {
                        Accept: "application/json",
                        "User-Agent": `CivicConnect/1.0 (civic issue reporting${process.env.CIVIC_CONTACT_EMAIL ? `; ${process.env.CIVIC_CONTACT_EMAIL}` : ""})`
                    },
                    signal: AbortSignal.timeout(10000)
                });
            } catch {
                throw Object.assign(new Error("The map search service is temporarily unavailable. You can still place the pin manually."), { status: 503 });
            }
            let data;
            try { data = await response.json(); } catch { data = null; }
            if (!response.ok) throw Object.assign(new Error("The map search service could not complete the request. You can still place the pin manually."), { status: 503 });
            const value = typeof data?.display_name === "string" ? data.display_name : data;
            cache.set(key, { value, expiresAt: now() + 24 * 60 * 60 * 1000 });
            return value;
        });
        queue = task.then(() => undefined, () => undefined);
        return task;
    }

    return {
        async search(query) {
            const key = `search:${query.toLocaleLowerCase()}`;
            const results = await request("/search", {
                format: "jsonv2", addressdetails: "1", limit: "5", countrycodes: "in", q: query
            }, key);
            if (!Array.isArray(results)) return [];
            return results.map(item => ({
                address: item.display_name,
                latitude: Number(item.lat),
                longitude: Number(item.lon)
            })).filter(item => typeof item.address === "string" && validCoordinates(item.latitude, item.longitude));
        },
        async reverse(latitude, longitude) {
            const key = `reverse:${Number(latitude).toFixed(5)},${Number(longitude).toFixed(5)}`;
            return request("/reverse", {
                format: "jsonv2", lat: String(latitude), lon: String(longitude), zoom: "18", addressdetails: "1"
            }, key);
        }
    };
}

function validCoordinates(latitude, longitude) {
    return Number.isFinite(latitude) && Number.isFinite(longitude) &&
        latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

module.exports = { createGeocoder, validCoordinates };
