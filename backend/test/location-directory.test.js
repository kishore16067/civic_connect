const test = require("node:test");
const assert = require("node:assert/strict");
const { createLocationDirectory, findOrCreateComplaintArea, validPlaceName } = require("../location-directory");

const stateRows = [
    { code: "29", name: "KARNATAKA" },
    { code: "33", name: "TAMIL NADU" },
    { code: "32", name: "KERALA" },
    { code: "27", name: "MAHARASHTRA" },
    { code: "18", name: "ASSAM" }
];
const districtRows = {
    "29": [{ code: "1", name: "BENGALURU URBAN" }],
    "33": [{ code: "2", name: "CHENNAI" }],
    "32": [{ code: "3", name: "ERNAKULAM" }],
    "27": [{ code: "4", name: "PUNE" }],
    "18": [{ code: "5", name: "KAMRUP METROPOLITAN" }]
};

function makeDirectory({ now = Date.now, fail = false } = {}) {
    const calls = [];
    const directory = createLocationDirectory({
        baseUrl: "https://locations.test/v1",
        now,
        fetchImpl: async url => {
            const parsed = new URL(url);
            calls.push(parsed);
            if (fail) throw new Error("offline");
            let data = [];
            if (parsed.pathname.endsWith("/states")) data = stateRows;
            if (parsed.pathname.endsWith("/districts")) data = districtRows[parsed.searchParams.get("state")] || [];
            if (parsed.pathname.endsWith("/subdistricts")) {
                data = [{ code: "99", name: "CENTRAL SUB-DISTRICT" }];
            }
            return { ok: true, status: 200, json: async () => ({ success: true, data, meta: { source: "LGD" } }) };
        }
    });
    return { directory, calls };
}

test("location directory returns states and filters districts and places by parent codes", async () => {
    const { directory, calls } = makeDirectory();
    const states = await directory.states();
    assert.deepEqual(states.data.map(item => item.name), ["KARNATAKA", "TAMIL NADU", "KERALA", "MAHARASHTRA", "ASSAM"]);
    for (const state of stateRows) {
        const districts = await directory.districts(state.code);
        assert.equal(districts.data.length, 1);
        const places = await directory.places(state.code, districts.data[0].code);
        assert.equal(places.data[0].name, "CENTRAL SUB-DISTRICT");
    }
    assert.deepEqual(calls.filter(url => url.pathname.endsWith("/districts")).map(url => url.searchParams.get("state")), stateRows.map(item => item.code));
    assert.ok(calls.filter(url => url.pathname.endsWith("/subdistricts")).every(url => url.searchParams.has("state") && url.searchParams.has("district")));
});

test("manual place is validated and stored with the verified state and district", async () => {
    const { directory } = makeDirectory();
    const statements = [];
    const db = { async query(sql, values) {
        statements.push({ sql, values });
        if (sql.startsWith("SELECT area_id")) return [[], []];
        return [{ insertId: 52 }, []];
    } };
    const areaId = await findOrCreateComplaintArea(db, directory, { stateCode: "32", districtCode: "3", place: "Kochi, Ward 4" });
    assert.equal(areaId, 52);
    assert.deepEqual(statements[1].values, ["Kochi, Ward 4", "Kochi, Ward 4", "KERALA", "ERNAKULAM", ""]);
    assert.equal(validPlaceName("തിരുവനന്തപുരം"), true);
    assert.equal(validPlaceName("  "), false);
    assert.equal(validPlaceName("<script>alert(1)</script>"), false);
});

test("location saving rejects a district from another state and empty places", async () => {
    const { directory } = makeDirectory();
    const db = { async query() { throw new Error("database should not be touched"); } };
    await assert.rejects(findOrCreateComplaintArea(db, directory, { stateCode: "32", districtCode: "2", place: "Kochi" }), { status: 400 });
    await assert.rejects(findOrCreateComplaintArea(db, directory, { stateCode: "32", districtCode: "3", place: "  " }), { status: 400 });
});

test("an existing location row is reused without adding a duplicate", async () => {
    const { directory } = makeDirectory();
    let inserts = 0;
    const db = { async query(sql) {
        if (sql.startsWith("SELECT area_id")) return [[{ area_id: 41 }], []];
        inserts += 1;
        return [{ insertId: 42 }, []];
    } };
    const areaId = await findOrCreateComplaintArea(db, directory, { stateCode: "29", districtCode: "1", place: "Bengaluru" });
    assert.equal(areaId, 41);
    assert.equal(inserts, 0);
});

test("directory failures become a clear service unavailable error", async () => {
    const { directory } = makeDirectory({ fail: true });
    await assert.rejects(directory.states(), { status: 503, message: /temporarily unavailable/ });
});
