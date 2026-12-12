const API_URL = window.CIVIC_API_URL;
const nextStatus = { "ASSIGNED": "IN PROGRESS", "IN PROGRESS": "RESOLVED" };
let assignedComplaints = [];

const byId = id => document.getElementById(id);
const complaintLocation = item => [...new Set([item.area_name, item.city, item.district, item.state].filter(Boolean))].join(", ");

async function api(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            credentials: "include",
            ...options,
            headers: { ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
        });
    } catch (error) {
        if (error instanceof TypeError) throw new Error("Cannot reach CivicConnect. Start the backend server and check the database connection.");
        throw error;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Request failed");
    return data;
}

function formatDate(value) {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "Date unavailable";
}

function setFilterOptions(select, values, placeholder) {
    const selected = select.value;
    select.replaceChildren(new Option(placeholder, ""));
    [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b)).forEach(value => select.add(new Option(value, value)));
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function updateCityOptions() {
    const state = byId("stateFilter").value;
    setFilterOptions(byId("cityFilter"), assignedComplaints.filter(item => !state || item.state === state).map(item => item.city), "All cities");
}

function populateFilters() {
    setFilterOptions(byId("statusFilter"), assignedComplaints.map(item => item.status), "All statuses");
    setFilterOptions(byId("categoryFilter"), assignedComplaints.map(item => item.category_name), "All categories");
    setFilterOptions(byId("stateFilter"), assignedComplaints.map(item => item.state), "All states");
    updateCityOptions();
}

function getVisibleComplaints() {
    const search = byId("complaintSearch").value.trim().toLowerCase();
    const status = byId("statusFilter").value;
    const category = byId("categoryFilter").value;
    const state = byId("stateFilter").value;
    const city = byId("cityFilter").value;
    return assignedComplaints.filter(item =>
        (!search || String(item.complaint_id).includes(search) || String(item.title || "").toLowerCase().includes(search)) &&
        (!status || item.status === status) &&
        (!category || item.category_name === category) &&
        (!state || item.state === state) &&
        (!city || item.city === city)
    );
}

async function updateComplaintStatus(complaintId, status, remarks, button) {
    if (status === "RESOLVED" && !remarks.trim()) {
        alert("Resolution remarks are required before resolving a complaint.");
        return;
    }
    button.disabled = true;
    try {
        const result = await api(`/api/staff/complaints/${complaintId}/status`, {
            method: "PATCH", body: JSON.stringify({ status, remarks: remarks.trim() })
        });
        byId("pageMessage").textContent = result.message;
        await loadAssignedComplaints();
    } catch (error) {
        alert(error.message);
        button.disabled = false;
    }
}

async function uploadCompletionPhotos(complaintId, input, button) {
    const files = [...input.files];
    if (!files.length) return alert("Choose at least one completion photo.");
    if (files.length > 4 || files.some(file => file.size > 1024 * 1024)) return alert("Choose up to 4 images, each 1 MB or smaller.");
    button.disabled = true;
    try {
        const formData = new FormData();
        files.forEach(file => formData.append("photos", file, file.name));
        const result = await api(`/api/staff/complaints/${complaintId}/completion-photos`, {
            method: "POST", body: formData
        });
        input.value = "";
        byId("pageMessage").textContent = result.message;
    } catch (error) {
        alert(error.message);
    } finally {
        button.disabled = false;
    }
}

function renderComplaintList() {
    const list = byId("complaintsList");
    list.replaceChildren();
    const visible = getVisibleComplaints();
    if (!visible.length) {
        list.textContent = assignedComplaints.length ? "No assigned complaints match these filters." : "No complaints are currently assigned to you.";
        list.className = "complaints-list empty-state";
        return;
    }
    list.className = "complaints-list";
    visible.forEach(complaint => {
        const card = document.createElement("article");
        card.className = "complaint-card";
        const title = document.createElement("h3");
        title.textContent = `Complaint #${complaint.complaint_id}: ${complaint.title}`;
        const meta = document.createElement("p");
        meta.textContent = `${complaint.category_name} · ${complaint.department_name} · ${complaintLocation(complaint)}`;
        const date = document.createElement("p");
        date.textContent = `Submitted: ${formatDate(complaint.created_at)} · Assigned: ${formatDate(complaint.assigned_at)}`;
        const status = document.createElement("p");
        status.className = "status-line";
        status.textContent = `Current status: ${complaint.status}`;
        const description = document.createElement("p");
        description.textContent = complaint.description || "No description provided.";

        const detailsLink = document.createElement("a");
        detailsLink.href = `staff-complaint-details.html?id=${encodeURIComponent(complaint.complaint_id)}`;
        detailsLink.textContent = "View complete details and history";
        const actions = document.createElement("div");
        actions.className = "staff-actions";
        const followingStatus = nextStatus[complaint.status];
        if (followingStatus) {
            const statusSelect = document.createElement("select");
            statusSelect.setAttribute("aria-label", `Next status for complaint ${complaint.complaint_id}`);
            statusSelect.add(new Option(followingStatus, followingStatus));
            const remarks = document.createElement("textarea");
            remarks.rows = 2;
            remarks.maxLength = 2000;
            remarks.placeholder = followingStatus === "RESOLVED" ? "Resolution remarks (required)" : "Progress remarks (optional)";
            remarks.setAttribute("aria-label", `Status remarks for complaint ${complaint.complaint_id}`);
            if (followingStatus === "RESOLVED") remarks.required = true;
            const update = document.createElement("button");
            update.textContent = followingStatus === "RESOLVED" ? "Mark resolved" : "Start work";
            update.addEventListener("click", () => updateComplaintStatus(complaint.complaint_id, statusSelect.value, remarks.value, update));
            actions.append(statusSelect, remarks, update);
        }

        if (complaint.status === "IN PROGRESS") {
            const photoInput = document.createElement("input");
            photoInput.type = "file";
            photoInput.accept = "image/jpeg,image/png,image/webp";
            photoInput.multiple = true;
            photoInput.setAttribute("aria-label", `Completion photographs for complaint ${complaint.complaint_id}`);
            const upload = document.createElement("button");
            upload.type = "button";
            upload.textContent = "Upload completion photos";
            upload.addEventListener("click", () => uploadCompletionPhotos(complaint.complaint_id, photoInput, upload));
            actions.append(photoInput, upload);
        }

        if (complaint.has_source_photo) {
            const image = document.createElement("img");
            image.className = "complaint-photo thumbnail";
            image.alt = `Photograph for complaint ${complaint.complaint_id}`;
            image.loading = "lazy";
            image.src = `${API_URL}/api/staff/complaints/${encodeURIComponent(complaint.complaint_id)}/source-photo`;
            image.addEventListener("error", () => image.remove(), { once: true });
            window.enablePhotoPreview?.(image);
            card.appendChild(image);
        }
        card.append(title, meta, date, status, description, detailsLink, actions);
        list.appendChild(card);
    });
}

async function loadAssignedComplaints() {
    try {
        const data = await api("/api/staff/complaints");
        assignedComplaints = data.complaints || [];
        populateFilters();
        renderComplaintList();
    } catch (error) {
        byId("complaintsList").textContent = error.message;
        byId("complaintsList").setAttribute("role", "alert");
    }
}

async function loadStaffProfile() {
    try {
        const data = await api("/api/staff/profile");
        byId("staffName").textContent = data.profile.full_name;
        byId("staffEmail").textContent = data.profile.email;
        byId("staffDepartment").textContent = data.profile.departments.length ? data.profile.departments.join(", ") : "No current department assignment";
    } catch (error) {
        byId("staffName").textContent = error.message;
        byId("staffDepartment").textContent = "Unavailable";
    }
}

async function logout() {
    const button = byId("logoutBtn");
    button.disabled = true;
    try {
        const response = await fetch(`${API_URL}/api/auth/logout`, { method: "POST", credentials: "include" });
        if (!response.ok) throw new Error("Logout failed; please try again.");
        sessionStorage.clear();
        window.location.href = "staff-login.html";
    } catch (error) {
        button.disabled = false;
        byId("pageMessage").textContent = error.message;
    }
}

["complaintSearch", "statusFilter", "categoryFilter", "cityFilter"].forEach(id => byId(id).addEventListener(id === "complaintSearch" ? "input" : "change", renderComplaintList));
byId("stateFilter").addEventListener("change", () => { updateCityOptions(); renderComplaintList(); });
byId("logoutBtn").addEventListener("click", logout);
Promise.all([loadStaffProfile(), loadAssignedComplaints()]);
