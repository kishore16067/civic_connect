
const API_URL = window.CIVIC_API_URL;

const loginForm = document.getElementById("loginForm");
const message = document.getElementById("message");


loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    const submit = loginForm.querySelector('[type="submit"]');
    submit.disabled = true;

    

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    try {
        message.textContent = "Logging in...";
        message.style.color = "blue";

        const response = await fetch(`${API_URL}/api/auth/login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            credentials: "include",
            body: JSON.stringify({
                email: email,
                password: password
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Login failed");
        }

        message.textContent = "Login successful!";
        message.style.color = "green";

        // Save basic user information for the frontend
        sessionStorage.setItem("user", JSON.stringify(data.user));

        // Redirect to complaint reporting page
        setTimeout(() => {
            window.location.href = "report.html";
        }, 1000);

    } catch (error) {
        message.textContent = error instanceof TypeError
            ? "Cannot reach CivicConnect. Start the backend server and open the frontend from its local web server."
            : error.message;
        message.style.color = "red";

        console.error("Login error:", error);
    } finally {
        if (document.visibilityState === "visible") submit.disabled = false;
    }
});
