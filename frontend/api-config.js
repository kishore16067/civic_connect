// Keep the frontend and API on the same hostname so authenticated cookies work.
(function () {
    const host = window.location.hostname || "127.0.0.1";
    const protocol = window.location.protocol === "https:" ? "https:" : "http:";
    window.CIVIC_API_URL = `${protocol}//${host}:5000`;
})();
