const API_URL = window.CIVIC_API_URL;

const stateSelect = document.getElementById("state");
const districtSelect = document.getElementById("district");
const placeSelect = document.getElementById("place");
const manualPlace = document.getElementById("manualPlace");
const locationMessage = document.getElementById("locationMessage");
const mapSearch = document.getElementById("mapSearch");
const mapSearchButton = document.getElementById("mapSearchButton");
const mapMessage = document.getElementById("mapMessage");
const mapSearchResults = document.getElementById("mapSearchResults");
const locationAddress = document.getElementById("locationAddress");
const selectedCoordinates = document.getElementById("selectedCoordinates");
let districtRequest = 0;
let placeRequest = 0;
let addressLookupTimer = null;
let knownAddressForNextPin = null;
let addressRequestVersion = 0;
let locationPicker = null;

function handleMapSelection(point) {
    selectedCoordinates.textContent = `Latitude ${point.latitude.toFixed(6)} · Longitude ${point.longitude.toFixed(6)}`;
    mapMessage.textContent = "Pin selected. Drag it to adjust the issue location.";
    clearTimeout(addressLookupTimer);
    const requestVersion = ++addressRequestVersion;
    if (knownAddressForNextPin) {
        locationAddress.value = knownAddressForNextPin;
        knownAddressForNextPin = null;
        return;
    }
    locationAddress.value = "";
    addressLookupTimer = setTimeout(() => reverseGeocode(point, requestVersion), 1100);
}

function createLocationPicker() {
    if (!window.CivicMap) return null;
    return window.CivicMap.createPicker("complaintLocationMap", handleMapSelection);
}

locationPicker = createLocationPicker();
if (!locationPicker) mapMessage.textContent = "The interactive map could not load. You can enter the address above, but a map pin is unavailable.";

locationAddress.addEventListener("input", () => { addressRequestVersion += 1; });

async function reverseGeocode(point, requestVersion) {
    try {
        const params = new URLSearchParams({ lat: String(point.latitude), lon: String(point.longitude) });
        const response = await fetch(`${API_URL}/api/locations/reverse?${params}`);
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Could not find a nearby address.");
        const selected = locationPicker?.getSelected();
        if (requestVersion === addressRequestVersion && selected?.latitude === point.latitude && selected?.longitude === point.longitude && result.address) locationAddress.value = result.address;
    } catch (error) {
        mapMessage.textContent = `${error.message} You can type the address manually.`;
    }
}

mapSearchButton.addEventListener("click", async () => {
    const query = mapSearch.value.trim();
    if (query.length < 3) {
        mapMessage.textContent = "Enter at least 3 characters to search.";
        return;
    }
    mapSearchButton.disabled = true;
    mapSearchResults.replaceChildren();
    mapMessage.textContent = "Searching the map…";
    try {
        const response = await fetch(`${API_URL}/api/locations/search?q=${encodeURIComponent(query)}`);
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Map search failed.");
        if (!result.results?.length) {
            mapMessage.textContent = "No matching address found. You can click the map and enter the address manually.";
            return;
        }
        mapMessage.textContent = "Choose the matching search result:";
        result.results.forEach(item => {
            const option = document.createElement("button");
            option.type = "button";
            option.textContent = item.address;
            option.addEventListener("click", () => {
                if (!locationPicker) {
                    locationAddress.value = item.address;
                    mapSearchResults.replaceChildren();
                    mapMessage.textContent = "Address selected; map pins are unavailable until the map loads.";
                    return;
                }
                knownAddressForNextPin = item.address;
                locationPicker?.select(item.latitude, item.longitude, true);
                mapSearchResults.replaceChildren();
            });
            mapSearchResults.appendChild(option);
        });
    } catch (error) {
        mapMessage.textContent = `${error.message} You can still place a pin manually.`;
    } finally {
        mapSearchButton.disabled = false;
    }
});

mapSearch.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        event.preventDefault();
        mapSearchButton.click();
    }
});

document.getElementById("useCurrentLocation").addEventListener("click", event => {
    const button = event.currentTarget;
    if (!locationPicker) {
        mapMessage.textContent = "The map is unavailable. You can still enter the address manually.";
        return;
    }
    if (!navigator.geolocation) {
        mapMessage.textContent = "This browser does not support location detection. You can still click the map.";
        return;
    }
    button.disabled = true;
    mapMessage.textContent = "Waiting for browser location permission…";
    navigator.geolocation.getCurrentPosition(position => {
        locationPicker?.select(position.coords.latitude, position.coords.longitude, true);
        button.disabled = false;
    }, error => {
        mapMessage.textContent = error.code === error.PERMISSION_DENIED
            ? "Location permission was declined. You can still search or place the pin manually."
            : "Could not find your current location. You can still search or place the pin manually.";
        button.disabled = false;
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
});

async function getLocations(path) {
    const response = await fetch(`${API_URL}${path}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Unable to load locations. Please try again.");
    if (Array.isArray(result)) return result.map(item => ({ code: item.code, name: item.state }));
    return result.data;
}

function resetSelect(select, text) {
    select.replaceChildren(new Option(text, ""));
    select.disabled = true;
}

async function loadStates() {
    try {
        const states = await getLocations("/api/locations/states");
        stateSelect.replaceChildren(new Option("Select State / Union Territory", ""));
        states.forEach(item => stateSelect.add(new Option(item.name, item.code)));
    } catch (error) {
        console.error("Error loading states:", error);
        stateSelect.replaceChildren(new Option("Unable to load states", ""));
        locationMessage.textContent = error.message;
    }
}

stateSelect.addEventListener("change", async () => {
    const stateCode = stateSelect.value;
    const requestId = ++districtRequest;
    placeRequest += 1;
    resetSelect(districtSelect, stateCode ? "Loading districts…" : "Select State First");
    resetSelect(placeSelect, "Select District First");
    manualPlace.value = "";
    locationMessage.textContent = "";
    if (!stateCode) return;
    try {
        const districts = await getLocations(`/api/locations/districts?state=${encodeURIComponent(stateCode)}`);
        if (requestId !== districtRequest || stateCode !== stateSelect.value) return;
        districtSelect.replaceChildren(new Option("Select District", ""));
        districts.forEach(item => districtSelect.add(new Option(item.name, item.code)));
        districtSelect.disabled = false;
    } catch (error) {
        if (requestId !== districtRequest || stateCode !== stateSelect.value) return;
        console.error("Error loading districts:", error);
        resetSelect(districtSelect, "Unable to load districts");
        locationMessage.textContent = error.message;
    }
});

districtSelect.addEventListener("change", async () => {
    const stateCode = stateSelect.value;
    const districtCode = districtSelect.value;
    const requestId = ++placeRequest;
    resetSelect(placeSelect, districtCode ? "Loading places…" : "Select District First");
    manualPlace.value = "";
    locationMessage.textContent = "";
    if (!districtCode) return;
    try {
        const places = await getLocations(`/api/locations/places?state=${encodeURIComponent(stateCode)}&district=${encodeURIComponent(districtCode)}`);
        if (requestId !== placeRequest || stateCode !== stateSelect.value || districtCode !== districtSelect.value) return;
        placeSelect.replaceChildren(new Option("Select a listed place (optional)", ""));
        places.forEach(item => placeSelect.add(new Option(item.name, item.name)));
        placeSelect.disabled = false;
    } catch (error) {
        if (requestId !== placeRequest || stateCode !== stateSelect.value || districtCode !== districtSelect.value) return;
        console.error("Error loading places:", error);
        resetSelect(placeSelect, "Place list unavailable; enter a place below");
        locationMessage.textContent = "Official place list is temporarily unavailable. You can still enter your place manually.";
    }
});

loadStates();
// Submit complaint form
const complaintForm = document.getElementById("complaintForm");
const photoInput = document.getElementById("image");
const photoMessage = document.getElementById("photoMessage");
const photoPreviews = document.getElementById("photoPreviews");
const submitButton = document.getElementById("submitBtn");
const MAX_PHOTOS = 4;
const MAX_PHOTO_SIZE = 2 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
let selectedPhotos = [];

function renderPhotoPreviews() {
    photoPreviews.replaceChildren();
    selectedPhotos.forEach((photo, index) => {
        const figure = document.createElement("figure");
        const image = document.createElement("img");
        image.src = photo.previewUrl;
        image.alt = `Selected complaint photograph ${index + 1}`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", `Remove photograph ${index + 1}`);
        remove.addEventListener("click", () => {
            URL.revokeObjectURL(photo.previewUrl);
            selectedPhotos.splice(index, 1);
            renderPhotoPreviews();
        });
        figure.append(image, remove);
        photoPreviews.appendChild(figure);
    });
}

photoInput.addEventListener("change", () => {
    photoMessage.textContent = "";
    for (const file of [...photoInput.files]) {
        if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
            photoMessage.textContent = `${file.name}: unsupported file type. Choose JPEG, PNG, or WebP.`;
            continue;
        }
        if (file.size > MAX_PHOTO_SIZE) {
            photoMessage.textContent = `${file.name}: each photograph must be 2 MB or smaller.`;
            continue;
        }
        if (selectedPhotos.length >= MAX_PHOTOS) {
            photoMessage.textContent = "A complaint can include no more than 4 photographs.";
            break;
        }
        const duplicate = selectedPhotos.some(item => item.file.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified);
        if (!duplicate) selectedPhotos.push({ file, previewUrl: URL.createObjectURL(file) });
    }
    photoInput.value = "";
    renderPhotoPreviews();
});

complaintForm.addEventListener("submit", async function (event) {
    event.preventDefault();

    const title = document.getElementById("title").value.trim();
    const category_id = document.getElementById("category").value;
    const description = document.getElementById("description").value.trim();
    const place = manualPlace.value.trim() || placeSelect.value.trim();

    const validPlace = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’()\/#&-]*$/u.test(place) && place.length <= 120;
    if (!title || !category_id || !description || !stateSelect.value || !districtSelect.value || !validPlace || !manualPlace.checkValidity()) {
        alert("Please fill in all required fields and enter a valid place name.");
        return;
    }

    submitButton.disabled = true;
    photoMessage.textContent = "";
    try {
        const formData = new FormData();
        formData.set("title", title);
        formData.set("category_id", String(Number(category_id)));
        formData.set("description", description);
        formData.set("state_code", stateSelect.value);
        formData.set("district_code", districtSelect.value);
        formData.set("place", place);
        const mapPoint = locationPicker?.getSelected();
        if (mapPoint) {
            formData.set("latitude", String(mapPoint.latitude));
            formData.set("longitude", String(mapPoint.longitude));
        }
        if (locationAddress.value.trim()) formData.set("location_address", locationAddress.value.trim());
        selectedPhotos.forEach(photo => formData.append("photos", photo.file, photo.file.name));
        const response = await fetch(`${API_URL}/api/complaints`, {
            method: "POST",
            credentials: "include",
            body: formData
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Complaint submission failed");
        }

        alert(
            "Complaint submitted successfully! Your Complaint ID is: " +
            data.complaint_id
        );

        complaintForm.reset();
        districtRequest += 1;
        placeRequest += 1;
        resetSelect(districtSelect, "Select State First");
        resetSelect(placeSelect, "Select District First");
        manualPlace.value = "";
        locationMessage.textContent = "";
        if (locationPicker) {
            locationPicker.map.remove();
            locationPicker = createLocationPicker();
        }
        addressRequestVersion += 1;
        knownAddressForNextPin = null;
        locationAddress.value = "";
        selectedCoordinates.textContent = "No map pin selected";
        mapMessage.textContent = "";
        mapSearchResults.replaceChildren();
        selectedPhotos.forEach(photo => URL.revokeObjectURL(photo.previewUrl));
        selectedPhotos = [];
        renderPhotoPreviews();

    } catch (error) {
        console.error("Complaint submission error:", error);
        alert(error.message);
    } finally {
        submitButton.disabled = false;
    }
});
