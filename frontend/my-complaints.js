const API_URL = window.CIVIC_API_URL;

const complaintsList = document.getElementById("complaintsList");
const formatLocation = complaint => [...new Set([complaint.area_name, complaint.city, complaint.district, complaint.state].filter(Boolean))].join(", ");

// Load complaints from backend
async function loadMyComplaints() {
    try {
        const response = await fetch(
            `${API_URL}/api/complaints/my`,
            {
                method: "GET",
                credentials: "include"
            }
        );

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(data.message || "Unable to load complaints");
        }

        complaintsList.innerHTML = "";

        if (data.complaints.length === 0) {
            complaintsList.textContent = "You haven't submitted any complaints yet.";
            return;
        }

        data.complaints.forEach(complaint => {
            const card = document.createElement("div");
            card.className = "complaint-card";

            const title = document.createElement("h3");
            title.textContent = complaint.title;

            const details = [
                `Complaint ID: ${complaint.complaint_id}`,
                `Category: ${complaint.category_name}`,
                `Location: ${formatLocation(complaint) || "Unavailable"}`,
                `Submitted: ${new Date(complaint.created_at).toLocaleString()}`
            ];

            card.appendChild(title);

            details.forEach(detail => {
                const paragraph = document.createElement("p");
                paragraph.textContent = detail;
                card.appendChild(paragraph);
            });

            const status = document.createElement("span");
            status.className = "status";
            status.textContent = complaint.status;

            const detailsLink = document.createElement("a");
            detailsLink.href = `complaint-details.html?id=${encodeURIComponent(complaint.complaint_id)}`;
            detailsLink.textContent = "View complaint and status history";
            detailsLink.className = "complaint-details-link";

            card.append(status, detailsLink);
            const photos = complaint.photos || [];
            if (photos.length || complaint.has_legacy_photo) {
                const gallery = document.createElement("div");
                gallery.className = "photo-gallery";
                if (complaint.has_legacy_photo) {
                    const figure = document.createElement("figure");
                    const image = document.createElement("img");
                    image.src = `${API_URL}/api/complaints/${encodeURIComponent(complaint.complaint_id)}/source-photo`;
                    image.alt = "Complaint photograph";
                    image.loading = "lazy";
                    image.addEventListener("error", () => figure.remove(), { once: true });
                    window.enablePhotoPreview?.(image);
                    const caption = document.createElement("figcaption");
                    caption.textContent = "Complaint photo";
                    figure.append(image, caption);
                    gallery.appendChild(figure);
                }
                photos.forEach(photo => {
                    const figure = document.createElement("figure");
                    const image = document.createElement("img");
                    image.src = `${API_URL}/api/complaints/${encodeURIComponent(complaint.complaint_id)}/photos/${encodeURIComponent(photo.photo_id)}`;
                    image.alt = photo.photo_type === "COMPLETION" ? "Staff completion photograph" : "Complaint photograph";
                    image.loading = "lazy";
                    image.addEventListener("error", () => figure.remove(), { once: true });
                    window.enablePhotoPreview?.(image);
                    const caption = document.createElement("figcaption");
                    caption.textContent = photo.photo_type === "COMPLETION" ? "Completion photo" : "Complaint photo";
                    figure.append(image, caption);
                    gallery.appendChild(figure);
                });
                card.appendChild(gallery);
            }
            complaintsList.appendChild(card);
        });

    } catch (error) {
        console.error("Error loading complaints:", error);
        complaintsList.textContent = error instanceof TypeError
            ? "Cannot reach CivicConnect. Start the backend server and check the database connection."
            : error.message;
    }
}

// Run when page loads
loadMyComplaints();
