const test = require("node:test");
const assert = require("node:assert/strict");
const { createGeocoder, validCoordinates } = require("../geocoding");

test("address search returns validated coordinates and identifies CivicConnect", async () => {
    let request;
    const geocoder = createGeocoder({ minimumIntervalMs: 0, fetchImpl: async (url, options) => {
        request = { url, options };
        return { ok: true, json: async () => [{ display_name: "Bengaluru, Karnataka, India", lat: "12.9716", lon: "77.5946" }] };
    } });
    const results = await geocoder.search("Cubbon Park, Bengaluru");
    assert.deepEqual(results, [{ address: "Bengaluru, Karnataka, India", latitude: 12.9716, longitude: 77.5946 }]);
    assert.equal(request.url.searchParams.get("countrycodes"), "in");
    assert.match(request.options.headers["User-Agent"], /CivicConnect/);
});

test("reverse geocoding returns an address and coordinate validation rejects out of range pins", async () => {
    const geocoder = createGeocoder({ minimumIntervalMs: 0, fetchImpl: async () => ({ ok: true, json: async () => ({ display_name: "Ernakulam, Kerala, India" }) }) });
    assert.equal(await geocoder.reverse(9.9816, 76.2999), "Ernakulam, Kerala, India");
    assert.equal(validCoordinates(9.9816, 76.2999), true);
    assert.equal(validCoordinates(91, 76.2999), false);
    assert.equal(validCoordinates(9, 181), false);
});

test("repeated geocoding requests use the server-side response cache", async () => {
    let calls = 0;
    const geocoder = createGeocoder({ minimumIntervalMs: 0, fetchImpl: async () => {
        calls += 1;
        return { ok: true, json: async () => [{ display_name: "Mysuru, Karnataka, India", lat: "12.3", lon: "76.6" }] };
    } });
    await geocoder.search("Mysuru");
    await geocoder.search("mysuru");
    assert.equal(calls, 1);
});
