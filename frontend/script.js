const API_URL = window.CIVIC_API_URL;

// Fetch complaint statistics from the backend
async function loadComplaintStats() {
    try {
        const response = await fetch(`${API_URL}/api/complaints/stats`);

        const data = await response.json();

        if (data.success) {
            document.getElementById("total").textContent = data.total;
            document.getElementById("resolved").textContent = data.resolved;
            document.getElementById("pending").textContent = data.pending;
        }

    } catch (error) {
        console.error("Unable to load complaint statistics:", error);
    }
}

// Load statistics when the page opens
loadComplaintStats();
