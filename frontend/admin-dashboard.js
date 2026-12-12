const API_URL = window.CIVIC_API_URL;
const STATUS_LIST = ["SUBMITTED", "UNDER REVIEW", "ASSIGNED", "IN PROGRESS", "RESOLVED", "REJECTED"];
const ADMIN_TRANSITIONS = {
    "SUBMITTED": ["UNDER REVIEW", "REJECTED"],
    "UNDER REVIEW": ["REJECTED"],
    "ASSIGNED": ["REJECTED"],
    "IN PROGRESS": ["REJECTED"],
    "RESOLVED": [],
    "REJECTED": []
};
let complaints = [];
let departments = [];
let staffMembers = [];
let categories = [];
let locations = [];

const byId = id => document.getElementById(id);
const complaintLocation = item => [...new Set([item.area_name, item.city, item.district, item.state].filter(Boolean))].join(", ");

async function api(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            credentials: "include",
            ...options,
            headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
        });
    } catch (error) {
        if (error instanceof TypeError) throw new Error("Cannot reach CivicConnect. Start the backend server and check the database connection.");
        throw error;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Request failed");
    return result;
}

function formatDate(value) {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "Date unavailable";
}

function countBy(items, getKey) {
    const counts = new Map();
    for (const item of items) {
        const key = getKey(item) || "Unspecified";
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function drawBarChart(canvasId, entries, color) {
    const canvas = byId(canvasId);
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;
    const scale = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 500;
    const height = 250;
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.scale(scale, scale);
    ctx.clearRect(0, 0, width, height);

    if (!entries.length) {
        ctx.fillStyle = "#64748b";
        ctx.font = "14px Arial";
        ctx.fillText("No complaint data available", 12, 28);
        return;
    }

    const shown = entries.slice(0, 8);
    const labelWidth = Math.min(145, Math.max(85, width * 0.34));
    const right = width - 38;
    const plotWidth = Math.max(80, right - labelWidth);
    const rowHeight = 29;
    const max = Math.max(...shown.map(entry => entry[1]), 1);
    ctx.font = "12px Arial";
    shown.forEach(([label, value], index) => {
        const y = 13 + index * rowHeight;
        ctx.fillStyle = "#475569";
        const shortLabel = label.length > 21 ? `${label.slice(0, 19)}…` : label;
        ctx.fillText(shortLabel, 4, y + 15);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(labelWidth, y, plotWidth, 18);
        ctx.fillStyle = color;
        const barWidth = Math.max(2, plotWidth * value / max);
        ctx.fillRect(labelWidth, y, barWidth, 18);
        ctx.fillStyle = "#0f172a";
        ctx.fillText(String(value), Math.min(labelWidth + barWidth + 5, right + 5), y + 14);
    });
}

function refreshDashboardStats() {
    byId("totalComplaints").textContent = complaints.length;
    byId("pendingComplaints").textContent = complaints.filter(item => ["SUBMITTED", "UNDER REVIEW", "ASSIGNED", "IN PROGRESS"].includes(item.status)).length;
    byId("resolvedComplaints").textContent = complaints.filter(item => item.status === "RESOLVED").length;
    byId("rejectedComplaints").textContent = complaints.filter(item => item.status === "REJECTED").length;
    drawBarChart("categoryChart", countBy(complaints, item => item.category_name), "#2563eb");
    drawBarChart("locationChart", countBy(complaints, item => [item.city, item.state].filter(Boolean).join(", ")), "#0f9f75");
}

function setOptions(select, values, placeholder) {
    const selected = select.value;
    select.replaceChildren(new Option(placeholder, ""));
    [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b)).forEach(value => select.add(new Option(value, value)));
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function setupFilters() {
    setOptions(byId("statusFilter"), STATUS_LIST, "All statuses");
    setOptions(byId("categoryFilter"), categories.map(item => item.category_name), "All categories");
    setOptions(byId("stateFilter"), locations.map(item => item.state), "All states");
    updateCityFilter();
}

function updateCityFilter() {
    const state = byId("stateFilter").value;
    setOptions(byId("cityFilter"), locations.filter(item => !state || item.state === state).map(item => item.city), "All cities");
}

function createHistoryLink(complaint) {
    const link = document.createElement("a");
    link.href = `complaint-details.html?id=${encodeURIComponent(complaint.complaint_id)}`;
    link.textContent = "View complete details and history";
    return link;
}

function renderRecentComplaints() {
    const target = byId("recentComplaints");
    target.replaceChildren();
    if (!complaints.length) {
        target.textContent = "No complaints have been submitted yet.";
        return;
    }
    complaints.slice(0, 6).forEach(complaint => {
        const item = document.createElement("article");
        item.className = "complaint-item";
        const title = document.createElement("h3");
        title.textContent = `#${complaint.complaint_id} · ${complaint.title}`;
        const meta = document.createElement("p");
        meta.textContent = `${complaint.status} · ${complaint.category_name} · ${formatDate(complaint.created_at)}`;
        item.append(title, meta, createHistoryLink(complaint));
        target.appendChild(item);
    });
}

function currentFilteredComplaints() {
    const search = byId("complaintSearch").value.trim().toLowerCase();
    const status = byId("statusFilter").value;
    const category = byId("categoryFilter").value;
    const state = byId("stateFilter").value;
    const city = byId("cityFilter").value;
    return complaints.filter(item =>
        (!search || String(item.complaint_id).includes(search) || String(item.title || "").toLowerCase().includes(search)) &&
        (!status || item.status === status) &&
        (!category || item.category_name === category) &&
        (!state || item.state === state) &&
        (!city || item.city === city)
    );
}

function renderComplaintList() {
    const target = byId("complaintsList");
    target.replaceChildren();
    const filtered = currentFilteredComplaints();
    if (!filtered.length) {
        target.textContent = "No complaints match these filters.";
        target.className = "complaints-list empty-state";
        return;
    }
    target.className = "complaints-list";
    filtered.forEach(complaint => {
        const card = document.createElement("article");
        card.className = "complaint-item";
        const title = document.createElement("h3");
        title.textContent = `Complaint #${complaint.complaint_id}: ${complaint.title}`;
        const details = document.createElement("p");
        details.textContent = `Citizen: ${complaint.full_name} · ${complaint.category_name} · ${complaintLocation(complaint)} · ${formatDate(complaint.created_at)}`;
        const description = document.createElement("p");
        description.textContent = complaint.description || "No description provided.";
        const status = document.createElement("span");
        status.className = "status-tag";
        status.textContent = complaint.status;
        const assignment = document.createElement("p");
        assignment.textContent = complaint.department_name ? `Assigned: ${complaint.department_name}${complaint.assigned_staff ? ` · ${complaint.assigned_staff}` : " · no individual staff member"}` : "Not assigned";

        const controls = document.createElement("div");
        controls.className = "complaint-actions";
        const transitionSelect = document.createElement("select");
        transitionSelect.setAttribute("aria-label", `Next status for complaint ${complaint.complaint_id}`);
        [complaint.status, ...(ADMIN_TRANSITIONS[complaint.status] || [])].forEach(value => transitionSelect.add(new Option(value, value)));
        const remarks = document.createElement("input");
        remarks.placeholder = "Status remarks (required for rejection)";
        remarks.setAttribute("aria-label", `Status remarks for complaint ${complaint.complaint_id}`);
        const updateButton = document.createElement("button");
        updateButton.textContent = "Update status";
        updateButton.disabled = transitionSelect.options.length < 2;
        updateButton.addEventListener("click", async () => {
            if (transitionSelect.value === "REJECTED" && !remarks.value.trim()) return alert("Enter a reason before rejecting this complaint.");
            updateButton.disabled = true;
            try {
                await api(`/api/admin/complaints/${complaint.complaint_id}/status`, { method: "PATCH", body: JSON.stringify({ status: transitionSelect.value, remarks: remarks.value.trim() }) });
                await loadDashboard();
            } catch (error) { alert(error.message); updateButton.disabled = false; }
        });

        const departmentSelect = document.createElement("select");
        departmentSelect.setAttribute("aria-label", `Department for complaint ${complaint.complaint_id}`);
        departmentSelect.add(new Option(departments.length ? "Select department" : "No departments configured", ""));
        departments.forEach(department => departmentSelect.add(new Option(department.department_name, department.department_id)));
        const staffSelect = document.createElement("select");
        staffSelect.setAttribute("aria-label", `Staff member for complaint ${complaint.complaint_id}`);
        staffSelect.add(new Option(staffMembers.length ? "No individual staff member" : "No staff accounts yet (optional)", ""));
        staffMembers.forEach(person => staffSelect.add(new Option(`${person.full_name} · ${person.email}`, person.user_id)));
        const assignButton = document.createElement("button");
        assignButton.textContent = "Assign department / staff";
        const statusAllowsAssignment = ["UNDER REVIEW", "ASSIGNED"].includes(complaint.status);
        assignButton.disabled = !statusAllowsAssignment || departments.length === 0;
        assignButton.addEventListener("click", async () => {
            if (!departmentSelect.value) return alert("Select a department first.");
            assignButton.disabled = true;
            try {
                await api(`/api/admin/complaints/${complaint.complaint_id}/assign`, { method: "POST", body: JSON.stringify({ department_id: Number(departmentSelect.value), assigned_to: staffSelect.value ? Number(staffSelect.value) : null }) });
                await loadDashboard();
            } catch (error) { alert(error.message); assignButton.disabled = false; }
        });
        const assignmentHelp = document.createElement("small");
        assignmentHelp.className = "assignment-help";
        assignmentHelp.textContent = !statusAllowsAssignment
            ? "First change the complaint to UNDER REVIEW and update its status. Then assign a department."
            : departments.length === 0
                ? "Add a department in the Departments section below before assigning. Staff assignment is optional."
                : staffMembers.length === 0
                    ? "Staff assignment is optional. Create a staff account if this complaint needs an individual assignee."
                    : "Choose a department. Individual staff assignment is optional.";
        controls.append(transitionSelect, remarks, updateButton, departmentSelect, staffSelect, assignButton, assignmentHelp, createHistoryLink(complaint));
        card.append(title, details, description, status, assignment, controls);
        target.appendChild(card);
    });
}

function renderStaff() {
    const target = byId("staffList");
    target.replaceChildren();
    if (!staffMembers.length) {
        target.textContent = "No staff accounts have been created.";
        return;
    }
    staffMembers.forEach(person => {
        const row = document.createElement("article");
        row.className = "staff-item";
        const identity = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = person.full_name;
        const meta = document.createElement("p");
        meta.textContent = `${person.email} · ${person.phone || "No phone recorded"} · Staff ID ${person.user_id}`;
        identity.append(name, meta);
        const form = document.createElement("form");
        form.className = "staff-password-form";
        const password = document.createElement("input");
        password.type = "password";
        password.minLength = 12;
        password.maxLength = 128;
        password.required = true;
        password.autocomplete = "new-password";
        password.placeholder = "New password (12+ chars)";
        password.setAttribute("aria-label", `New password for ${person.full_name}`);
        const button = document.createElement("button");
        button.type = "submit";
        button.textContent = "Reset password";
        form.append(password, button);
        form.addEventListener("submit", async event => {
            event.preventDefault();
            try {
                await api(`/api/admin/staff/${person.user_id}/password`, { method: "PATCH", body: JSON.stringify({ password: password.value }) });
                password.value = "";
                byId("staffFormMessage").textContent = `Password updated for ${person.full_name}.`;
            } catch (error) { alert(error.message); }
        });
        row.append(identity, form);
        target.appendChild(row);
    });
}

function renderDepartments() {
    const target = byId("departmentList");
    target.replaceChildren();
    byId("departmentSetupHint").textContent = departments.length
        ? "Departments available for complaint assignment."
        : "No departments are configured yet. Add at least one to enable assignment.";
    if (!departments.length) {
        target.textContent = "No departments have been added yet.";
        return;
    }
    departments.forEach(department => {
        const chip = document.createElement("span");
        chip.className = "department-chip";
        chip.textContent = department.department_name;
        target.appendChild(chip);
    });
}

function renderFeedback(rows, configured) {
    const target = byId("feedbackList");
    target.replaceChildren();
    if (!configured) {
        target.textContent = "The current database has no feedback/ratings table, so no feedback can be displayed. Add feedback collection to the existing schema before using this panel.";
        return;
    }
    if (!rows.length) {
        target.textContent = "No citizen feedback has been submitted yet.";
        return;
    }
    rows.forEach(entry => {
        const card = document.createElement("article");
        card.className = "feedback-item";
        const heading = document.createElement("strong");
        heading.textContent = `${entry.rating == null ? "No rating" : `Rating: ${entry.rating}/5`} · ${entry.citizen_name || "Citizen"}${entry.complaint_id ? ` · Complaint #${entry.complaint_id}` : ""}`;
        const comment = document.createElement("p");
        comment.textContent = entry.comment || "No written feedback.";
        const date = document.createElement("p");
        date.textContent = formatDate(entry.created_at);
        const title = document.createElement("p");
        title.textContent = entry.complaint_title || "Complaint title unavailable";
        const detailsLink = document.createElement("a");
        detailsLink.href = `complaint-details.html?id=${encodeURIComponent(entry.complaint_id)}`;
        detailsLink.textContent = "View complaint details";
        card.append(heading, title, comment, date, detailsLink);
        target.appendChild(card);
    });
}

async function loadDashboard() {
    try {
        const [dashboard, staffData, departmentData, feedbackData] = await Promise.all([
            api("/api/admin/complaints"),
            api("/api/admin/staff"),
            api("/api/admin/departments"),
            api("/api/admin/feedback")
        ]);
        complaints = dashboard.complaints || [];
        categories = dashboard.categories || [];
        locations = dashboard.locations || [];
        staffMembers = staffData.staff || [];
        departments = departmentData.departments || [];
        refreshDashboardStats();
        setupFilters();
        renderRecentComplaints();
        renderComplaintList();
        renderStaff();
        renderDepartments();
        renderFeedback(feedbackData.feedback || [], feedbackData.configured);
    } catch (error) {
        byId("complaintsList").textContent = error.message;
        byId("recentComplaints").textContent = error.message;
        console.error("Admin dashboard error:", error.message);
    }
}

["complaintSearch", "statusFilter", "categoryFilter", "cityFilter"].forEach(id => byId(id).addEventListener(id === "complaintSearch" ? "input" : "change", renderComplaintList));
byId("stateFilter").addEventListener("change", () => { updateCityFilter(); renderComplaintList(); });
byId("staffCreateForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    byId("staffFormMessage").textContent = "";
    try {
        const result = await api("/api/admin/staff", { method: "POST", body: JSON.stringify(data) });
        form.reset();
        byId("staffFormMessage").textContent = result.message;
        await loadDashboard();
    } catch (error) { byId("staffFormMessage").textContent = error.message; }
});

byId("departmentCreateForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const input = byId("departmentName");
    const button = form.querySelector('button[type="submit"]');
    const message = byId("departmentFormMessage");
    message.textContent = "";
    button.disabled = true;
    try {
        const result = await api("/api/admin/departments", {
            method: "POST",
            body: JSON.stringify({ department_name: input.value.trim() })
        });
        message.textContent = result.message || "Department added.";
        form.reset();
        await loadDashboard();
    } catch (error) {
        message.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});

byId("logoutBtn").addEventListener("click", async () => {
    try { await fetch(`${API_URL}/api/auth/logout`, { method: "POST", credentials: "include" }); }
    finally { sessionStorage.clear(); window.location.href = "admin-login.html"; }
});

window.addEventListener("resize", () => { refreshDashboardStats(); });
loadDashboard();
