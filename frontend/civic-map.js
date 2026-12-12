(function () {
    function validCoordinates(latitude, longitude) {
        return Number.isFinite(latitude) && Number.isFinite(longitude) &&
            latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
    }

    function createBaseMap(element, latitude, longitude, zoom) {
        const map = L.map(element, { scrollWheelZoom: false }).setView([latitude, longitude], zoom);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>'
        }).addTo(map);
        return map;
    }

    function createPicker(elementId, onSelect) {
        const element = document.getElementById(elementId);
        if (!element || !window.L) return null;
        const map = createBaseMap(element, 22.9734, 78.6569, 4.5);
        let marker = null;
        let selected = null;

        function select(latitude, longitude, recenter = false) {
            if (!validCoordinates(latitude, longitude)) return false;
            selected = { latitude: Number(latitude), longitude: Number(longitude) };
            if (!marker) {
                marker = L.marker([selected.latitude, selected.longitude], { draggable: true }).addTo(map);
                marker.on("dragend", () => {
                    const point = marker.getLatLng();
                    select(point.lat, point.lng, false);
                });
            } else marker.setLatLng([selected.latitude, selected.longitude]);
            if (recenter) map.setView([selected.latitude, selected.longitude], 16);
            onSelect?.({ ...selected });
            return true;
        }

        map.on("click", event => select(event.latlng.lat, event.latlng.lng));
        return {
            map,
            select(latitude, longitude, recenter = true) { return select(latitude, longitude, recenter); },
            getSelected() { return selected ? { ...selected } : null; }
        };
    }

    function showLocation(elementId, latitude, longitude) {
        const element = document.getElementById(elementId);
        const lat = Number(latitude);
        const lon = Number(longitude);
        if (!element || !window.L || !validCoordinates(lat, lon)) return null;
        const map = createBaseMap(element, lat, lon, 16);
        L.marker([lat, lon]).addTo(map);
        requestAnimationFrame(() => map.invalidateSize());
        return map;
    }

    function renderComplaintLocation(complaint) {
        const section = document.getElementById("complaintLocationSection");
        const map = document.getElementById("complaintLocationMap");
        const address = document.getElementById("complaintLocationAddress");
        const coordinates = document.getElementById("complaintCoordinates");
        const directions = document.getElementById("complaintDirections");
        const unavailable = document.getElementById("complaintMapUnavailable");
        const hasAnyLocation = Boolean(complaint.location_address) ||
            (complaint.latitude !== null && complaint.latitude !== undefined && complaint.longitude !== null && complaint.longitude !== undefined);
        if (!hasAnyLocation) return;

        section.hidden = false;
        address.textContent = complaint.location_address || "No address was saved for this pin.";
        const lat = Number(complaint.latitude);
        const lon = Number(complaint.longitude);
        const hasPin = complaint.latitude !== null && complaint.latitude !== undefined && complaint.longitude !== null && complaint.longitude !== undefined && validCoordinates(lat, lon);
        if (!hasPin) {
            map.hidden = true;
            unavailable.hidden = false;
            directions.hidden = true;
            coordinates.textContent = "Coordinates unavailable";
            return;
        }
        coordinates.textContent = `Latitude ${lat.toFixed(6)} · Longitude ${lon.toFixed(6)}`;
        directions.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lon}`)}`;
        directions.hidden = false;
        unavailable.hidden = true;
        map.hidden = false;
        showLocation("complaintLocationMap", lat, lon);
    }

    window.CivicMap = { createPicker, showLocation, renderComplaintLocation, validCoordinates };
})();
