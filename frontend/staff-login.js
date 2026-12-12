const API_URL = window.CIVIC_API_URL;

const staffLoginForm = document.getElementById("staffLoginForm");
const message = document.getElementById("message");

staffLoginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    const submit = staffLoginForm.querySelector('[type="submit"]');
    submit.disabled = true;

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    try {
        message.textContent = "Checking staff credentials...";
        message.style.color = "blue";

        const response = await fetch(`${API_URL}/api/auth/staff-login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            credentials: "include",
            body: JSON.stringify({ email, password })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Staff login failed");
        }

        message.textContent = "Staff login successful!";
        message.style.color = "green";

        setTimeout(() => {
            window.location.href = "staff-dashboard.html";
        }, 1000);

    } catch (error) {
        message.textContent = error instanceof TypeError
            ? "Cannot reach CivicConnect. Start the backend server and open the frontend from its local web server."
            : error.message;
        message.style.color = "red";
        console.error("Staff login error:", error);
    } finally {
        submit.disabled = false;
    }
});
