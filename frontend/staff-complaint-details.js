const API_URL = window.CIVIC_API_URL;
const complaintId = new URLSearchParams(window.location.search).get("id");
const complaintLocation = item => [...new Set([item.area_name, item.city, item.district, item.state].filter(Boolean))].join(", ");
const message = document.getElementById("detailMessage");

function formatDate(value) {
    if (!value) return "Timestamp unavailable";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Timestamp unavailable" : date.toLocaleString();
}

function formatStatus(value) {
    return String(value || "Unknown").toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
}

async function logout() {
    const button = document.getElementById("logoutBtn");
    button.disabled = true;
    try {
        const response = await fetch(`${API_URL}/api/auth/logout`, { method: "POST", credentials: "include" });
        if (!response.ok) throw new Error("Logout failed; please try again.");
        sessionStorage.clear();
        window.location.href = "staff-login.html";
    } catch (error) {
        button.disabled = false;
        message.textContent = error.message;
    }
}

document.getElementById("logoutBtn").addEventListener("click", logout);

async function loadDetail() {
    if (!/^\d+$/.test(complaintId || "")) {
        message.textContent = "A valid complaint ID is required.";
        return;
    }
    try {
        const response = await fetch(`${API_URL}/api/staff/complaints/${encodeURIComponent(complaintId)}`, { credentials: "include" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Unable to load this complaint.");
        const complaint = data.complaint;
        document.title = `Complaint #${complaint.complaint_id} | CivicConnect`;
        document.getElementById("complaintTitle").textContent = `#${complaint.complaint_id} · ${complaint.title}`;
        document.getElementById("complaintMeta").textContent = `${complaint.status} · ${complaint.category_name} · ${complaintLocation(complaint)} · Submitted ${formatDate(complaint.created_at)}`;
        document.getElementById("citizenName").textContent = complaint.citizen_name || "Citizen";
        document.getElementById("departmentName").textContent = complaint.department_name;
        document.getElementById("complaintDescription").textContent = complaint.description || "No description provided.";

        if (complaint.has_source_photo) {
            const image = document.getElementById("sourcePhoto");
            image.src = `${API_URL}/api/staff/complaints/${encodeURIComponent(complaintId)}/source-photo`;
            image.addEventListener("error", () => { document.getElementById("sourcePhotoSection").hidden = true; }, { once: true });
            window.enablePhotoPreview?.(image);
            document.getElementById("sourcePhotoSection").hidden = false;
        }

        const citizenPhotos = document.getElementById("citizenPhotos");
        if (!complaint.citizen_photos.length) citizenPhotos.textContent = "No citizen photographs are available.";
        else complaint.citizen_photos.forEach(photo => {
            const figure = document.createElement("figure");
            const image = document.createElement("img");
            image.className = "complaint-photo";
            image.alt = `Citizen complaint photo ${photo.photo_id}`;
            image.loading = "lazy";
            image.src = `${API_URL}/api/staff/complaints/${encodeURIComponent(complaintId)}/photos/${encodeURIComponent(photo.photo_id)}`;
            image.addEventListener("error", () => figure.remove(), { once: true });
            window.enablePhotoPreview?.(image);
            figure.appendChild(image);
            citizenPhotos.appendChild(figure);
        });

        const gallery = document.getElementById("completionPhotos");
        if (!complaint.completion_photos.length) gallery.textContent = "No completion photos have been uploaded.";
        else complaint.completion_photos.forEach(photo => {
            const figure = document.createElement("figure");
            const image = document.createElement("img");
            image.className = "complaint-photo";
            image.alt = `Completion photo ${photo.photo_id}`;
            image.loading = "lazy";
            image.src = `${API_URL}/api/staff/complaints/${encodeURIComponent(complaintId)}/photos/${encodeURIComponent(photo.photo_id)}`;
            image.addEventListener("error", () => figure.remove(), { once: true });
            window.enablePhotoPreview?.(image);
            const caption = document.createElement("figcaption");
            caption.textContent = `Uploaded by staff ID ${photo.uploaded_by} · ${formatDate(photo.uploaded_at)}`;
            figure.append(image, caption);
            gallery.appendChild(figure);
        });

        const history = document.getElementById("statusHistory");
        if (!complaint.history.length) history.textContent = "No status history is available.";
        else complaint.history.forEach(event => {
            const item = document.createElement("li");
            item.className = "history-entry";
            const change = document.createElement("strong");
            change.textContent = `${event.previous_status ? formatStatus(event.previous_status) : "Complaint created"} → ${formatStatus(event.new_status)}`;
            const actor = document.createElement("p");
            actor.textContent = `Updated by ${event.updated_by_name || "Unknown user"}${event.updated_by_role ? ` (${formatStatus(event.updated_by_role)})` : ""} · ${formatDate(event.timestamp)}`;
            item.append(change, actor);
            if (event.remarks) {
                const remarks = document.createElement("p");
                remarks.textContent = `Remarks: ${event.remarks}`;
                item.appendChild(remarks);
            }
            history.appendChild(item);
        });
        document.getElementById("complaintDetail").hidden = false;
        window.CivicMap?.renderComplaintLocation(complaint);
        message.hidden = true;
    } catch (error) {
        message.textContent = error.message;
        message.setAttribute("role", "alert");
    }
}

loadDetail();
