const API_URL = window.CIVIC_API_URL;
const byId = id => document.getElementById(id);
async function api(path, options = {}) {
    const response = await fetch(`${API_URL}${path}`, { credentials: "include", ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Request failed");
    return data;
}
function formatDate(value) { const date = value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString() : "Not available"; }
function setStats(stats) {
    const labels = [["total", "Total"], ["submitted", "Submitted"], ["pending", "Pending"], ["in_progress", "In progress"], ["resolved", "Resolved"], ["rejected", "Rejected"]];
    const target = byId("stats"); target.replaceChildren();
    labels.forEach(([key, label]) => { const item = document.createElement("div"); item.className = "stat"; const value = document.createElement("strong"); value.textContent = String(stats[key] || 0); const caption = document.createElement("span"); caption.textContent = label; item.append(value, caption); target.appendChild(item); });
}
async function load() {
    try {
        const data = await api("/api/citizen/profile"); const p = data.profile;
        byId("citizen-name").textContent = p.full_name; byId("citizen-email").textContent = p.email; byId("citizen-phone").textContent = p.phone || "Not provided"; byId("created-at").textContent = formatDate(p.created_at); byId("email-input").value = p.email;
        const form = byId("profile-form"); form.elements.full_name.value = p.full_name; form.elements.phone.value = p.phone || ""; setStats(data.stats || {});
        byId("profile-message").hidden = true; byId("profile-content").hidden = false;
    } catch (error) { byId("profile-message").textContent = error.message; }
}
byId("profile-form").addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('[type="submit"]'); button.disabled = true; try { const result = await api("/api/citizen/profile", { method: "PATCH", body: JSON.stringify({ full_name: form.elements.full_name.value, phone: form.elements.phone.value }) }); byId("profile-save-message").textContent = result.message; byId("citizen-name").textContent = form.elements.full_name.value.trim(); byId("citizen-phone").textContent = form.elements.phone.value; } catch (error) { byId("profile-save-message").textContent = error.message; } finally { button.disabled = false; } });
byId("password-form").addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('[type="submit"]'); button.disabled = true; try { const result = await api("/api/citizen/password", { method: "PATCH", body: JSON.stringify(Object.fromEntries(new FormData(form))) }); byId("password-message").textContent = result.message; form.reset(); } catch (error) { byId("password-message").textContent = error.message; } finally { button.disabled = false; } });
load();
