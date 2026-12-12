const API_URL = window.CIVIC_API_URL;
const params = new URLSearchParams(window.location.search);
const complaintId = params.get("id");
const pageMessage = document.getElementById("page-message");
const detail = document.getElementById("complaint-detail");

function formatStatus(value) {
    return String(value || "Unknown").toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
}

function formatDate(value) {
    if (!value) return "Timestamp unavailable for this older entry";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Timestamp unavailable" : date.toLocaleString();
}

function formatComplaintLocation(complaint) {
    return [...new Set([complaint.area_name, complaint.city, complaint.district, complaint.state].filter(Boolean))].join(", ") || "Location unavailable";
}

function renderTimeline(complaint) {
    const list = document.getElementById("status-timeline");
    const statuses = complaint.timeline || ["SUBMITTED", "UNDER REVIEW", "ASSIGNED", "IN PROGRESS", "RESOLVED"];
    const isRejected = complaint.status === "REJECTED";
    const lastHistory = complaint.history[complaint.history.length - 1];
    const reachedStatus = isRejected ? lastHistory?.previous_status : complaint.status;
    const reachedIndex = statuses.indexOf(reachedStatus);

    statuses.forEach((status, index) => {
        const step = document.createElement("li");
        step.textContent = formatStatus(status);
        if (reachedIndex >= 0 && index < reachedIndex) step.classList.add("complete");
        if (reachedIndex >= 0 && index === reachedIndex) step.classList.add(isRejected ? "complete" : "current");
        list.appendChild(step);
    });

    if (isRejected) {
        const rejectedStep = document.getElementById("rejected-step");
        rejectedStep.hidden = false;
        rejectedStep.textContent = "REJECTED — " + (complaint.rejection_reason || "See the history below for the recorded reason.");
        const panel = document.getElementById("rejection-panel");
        panel.hidden = false;
        document.getElementById("rejection-reason").textContent = complaint.rejection_reason || "No explanation was recorded.";
    }
}

function renderHistory(history) {
    const list = document.getElementById("history-list");
    if (!history.length) {
        const empty = document.createElement("li");
        empty.className = "empty-history";
        empty.textContent = "No status history is available.";
        list.appendChild(empty);
        return;
    }

    history.forEach(entry => {
        const item = document.createElement("li");
        item.className = "history-entry";
        const change = document.createElement("div");
        change.className = "history-change";
        const previous = document.createElement("span");
        previous.textContent = entry.previous_status ? formatStatus(entry.previous_status) : "No previous status";
        const arrow = document.createElement("span");
        arrow.className = "arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "→";
        const next = document.createElement("span");
        next.textContent = formatStatus(entry.new_status);
        change.append(previous, arrow, next);

        const actor = document.createElement("p");
        const actorName = entry.updated_by_name || "Unknown user";
        const actorRole = entry.updated_by_role ? ` · ${formatStatus(entry.updated_by_role)}` : "";
        actor.textContent = `Updated by: ${actorName}${actorRole} (user ID ${entry.updated_by ?? "unknown"})`;
        actor.className = "history-meta";

        const timestamp = document.createElement("p");
        timestamp.textContent = `Time: ${formatDate(entry.timestamp)}`;
        timestamp.className = "history-meta";

        item.append(change, actor, timestamp);
        if (entry.remarks) {
            const remarks = document.createElement("p");
            remarks.textContent = `Remarks: ${entry.remarks}`;
            item.appendChild(remarks);
        }
        list.appendChild(item);
    });
}

function renderPhotoGallery(elementId, photos, label) {
    const gallery = document.getElementById(elementId);
    gallery.replaceChildren();
    if (!photos.length) {
        gallery.textContent = `No ${label} are available.`;
        return;
    }
    photos.forEach(photo => {
        const figure = document.createElement("figure");
        const image = document.createElement("img");
        image.src = `${API_URL}/api/complaints/${encodeURIComponent(complaintId)}/photos/${encodeURIComponent(photo.photo_id)}`;
        image.alt = `${label} photograph ${photo.photo_id}`;
        image.loading = "lazy";
        image.addEventListener("error", () => {
            figure.remove();
            if (!gallery.querySelector("figure")) gallery.textContent = `${label} could not be loaded.`;
        }, { once: true });
        window.enablePhotoPreview?.(image);
        const caption = document.createElement("figcaption");
        caption.textContent = photo.uploaded_at ? formatDate(photo.uploaded_at) : label;
        figure.append(image, caption);
        gallery.appendChild(figure);
    });
}

function renderFeedback(complaint) {
    const formPanel = document.getElementById("citizen-feedback");
    const readPanel = document.getElementById("feedback-readonly");
    const saved = complaint.feedback;
    if (complaint.feedback_unavailable) {
        if (complaint.status === "RESOLVED") {
            readPanel.hidden = false;
            document.getElementById("feedback-summary").textContent = "Feedback is temporarily unavailable because the feedback database setup is incomplete.";
        }
        return;
    }
    if (complaint.is_admin_view) {
        if (saved) {
            readPanel.hidden = false;
            document.getElementById("feedback-summary").textContent = `${saved.rating}/5 · ${saved.comments || "No written comment"} · ${formatDate(saved.updated_at || saved.created_at)}`;
        }
        return;
    }
    if (complaint.status !== "RESOLVED") return;
    formPanel.hidden = false;
    if (saved) {
        document.getElementById("feedback-rating").value = String(saved.rating);
        document.getElementById("feedback-comments").value = saved.comments || "";
        document.getElementById("feedback-message").textContent = "You can update your feedback and save again.";
    }
    document.getElementById("feedback-form").addEventListener("submit", async event => {
        event.preventDefault();
        const message = document.getElementById("feedback-message");
        const button = event.currentTarget.querySelector('[type="submit"]');
        button.disabled = true;
        try {
            const response = await fetch(`${API_URL}/api/complaints/${encodeURIComponent(complaintId)}/feedback`, {
                method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rating: Number(document.getElementById("feedback-rating").value), comments: document.getElementById("feedback-comments").value })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || "Unable to save feedback");
            message.textContent = data.message;
        } catch (error) { message.textContent = error.message; }
        finally { button.disabled = false; }
    });
}

async function loadComplaint() {
    if (!complaintId || !/^\d+$/.test(complaintId)) {
        pageMessage.textContent = "A valid complaint ID is required.";
        return;
    }
    try {
        const response = await fetch(`${API_URL}/api/complaints/${encodeURIComponent(complaintId)}`, {
            credentials: "include"
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Unable to load this complaint.");

        const complaint = data.complaint;
        document.title = `Complaint #${complaint.complaint_id} | CivicConnect`;
        const citizenNavigation = document.querySelector("[data-citizen-navigation]");
        if (complaint.is_admin_view) {
            document.getElementById("view-type").textContent = "ADMIN AUDIT VIEW";
            const backLink = document.createElement("a");
            backLink.href = "admin-dashboard.html";
            backLink.textContent = "Back to admin dashboard";
            citizenNavigation.replaceChildren(backLink);
        }
        citizenNavigation.hidden = false;
        document.getElementById("complaint-title").textContent = complaint.title;
        document.getElementById("complaint-id").textContent = `Complaint ID: ${complaint.complaint_id}`;
        const currentStatus = document.getElementById("current-status");
        currentStatus.textContent = formatStatus(complaint.status);
        if (complaint.status === "REJECTED") currentStatus.classList.add("rejected");
        if (complaint.status === "RESOLVED") currentStatus.classList.add("resolved");
        document.getElementById("category").textContent = complaint.category_name || "Uncategorized";
        document.getElementById("location").textContent = formatComplaintLocation(complaint);
        document.getElementById("submitted").textContent = formatDate(complaint.created_at);
        document.getElementById("description").textContent = complaint.description || "No description was provided.";
        if (complaint.has_legacy_photo) {
            const legacyPhoto = document.getElementById("legacy-photo");
            legacyPhoto.src = `${API_URL}/api/complaints/${encodeURIComponent(complaintId)}/source-photo`;
            legacyPhoto.addEventListener("error", () => { document.getElementById("legacy-photo-section").hidden = true; }, { once: true });
            window.enablePhotoPreview?.(legacyPhoto);
            document.getElementById("legacy-photo-section").hidden = false;
        }
        renderPhotoGallery("citizen-photo-gallery", complaint.citizen_photos || [], "complaint photographs");
        renderPhotoGallery("completion-photo-gallery", complaint.completion_photos || [], "completion photographs");
        if (complaint.department_name) {
            const assignmentFact = document.getElementById("assignment-fact");
            assignmentFact.hidden = false;
            document.getElementById("assignment").textContent = complaint.department_name + (complaint.assigned_staff ? ` · ${complaint.assigned_staff}` : "");
        }
        renderTimeline(complaint);
        renderHistory(complaint.history || []);
        renderFeedback(complaint);
        pageMessage.hidden = true;
        detail.hidden = false;
        window.CivicMap?.renderComplaintLocation(complaint);
    } catch (error) {
        pageMessage.textContent = error instanceof TypeError
            ? "Cannot reach CivicConnect. Start the backend server and check the database connection."
            : error.message;
        pageMessage.setAttribute("role", "alert");
    }
}

loadComplaint();
