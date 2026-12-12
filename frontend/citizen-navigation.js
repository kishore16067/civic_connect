(function () {
    const apiUrl = window.CIVIC_API_URL;
    const nav = document.querySelector("[data-citizen-navigation]");
    if (!nav) return;

    const currentPage = window.location.pathname.split("/").pop() || "index.html";
    nav.querySelectorAll("a[href]").forEach(link => {
        if (link.getAttribute("href") === currentPage) link.setAttribute("aria-current", "page");
    });

    const logoutButton = nav.querySelector("[data-citizen-logout]");
    logoutButton?.addEventListener("click", async () => {
        const originalText = logoutButton.textContent;
        logoutButton.disabled = true;
        logoutButton.textContent = "Logging out…";
        try {
            const response = await fetch(`${apiUrl}/api/auth/logout`, { method: "POST", credentials: "include" });
            if (!response.ok) throw new Error("Unable to end your session. Please try again.");
            sessionStorage.removeItem("user");
            window.location.replace("index.html");
        } catch (error) {
            logoutButton.disabled = false;
            logoutButton.textContent = originalText;
            const status = document.getElementById("citizen-nav-message");
            if (status) status.textContent = error.message;
        }
    });

    const main = document.querySelector("main");
    const status = document.getElementById("citizen-nav-message");
    if (document.body.dataset.requiresCitizen !== "true") return;
    if (main) {
        main.inert = true;
        main.setAttribute("aria-busy", "true");
    }
    if (status) status.textContent = "Checking your sign-in…";

    fetch(`${apiUrl}/api/citizen/profile`, { credentials: "include" })
        .then(async response => {
            if (response.status === 401 || response.status === 403) {
                sessionStorage.removeItem("user");
                window.location.replace("login.html");
                return false;
            }
            if (!response.ok) throw new Error("We couldn’t verify your sign-in. Please refresh to try again.");
            return true;
        })
        .then(authorized => {
            if (!authorized) return;
            if (main) {
                main.inert = false;
                main.removeAttribute("aria-busy");
            }
            if (status) status.textContent = "";
        })
        .catch(error => {
            if (main) {
                main.inert = false;
                main.removeAttribute("aria-busy");
            }
            if (status) status.textContent = error.message;
        });
})();
