(function () {
    let dialog;
    function getDialog() {
        if (dialog) return dialog;
        dialog = document.createElement("dialog");
        dialog.className = "photo-preview-modal";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "photo-preview-close";
        close.textContent = "Close";
        close.addEventListener("click", () => dialog.close());
        const image = document.createElement("img");
        image.alt = "Expanded photograph";
        dialog.append(close, image);
        dialog.addEventListener("click", event => {
            if (event.target === dialog) dialog.close();
        });
        dialog.addEventListener("close", () => { image.removeAttribute("src"); });
        document.body.appendChild(dialog);
        return dialog;
    }

    window.openPhotoPreview = (src, alt = "Expanded photograph") => {
        const modal = getDialog();
        const image = modal.querySelector("img");
        image.src = src;
        image.alt = alt;
        modal.showModal();
    };

    window.enablePhotoPreview = image => {
        image.tabIndex = 0;
        image.setAttribute("role", "button");
        image.addEventListener("click", () => window.openPhotoPreview(image.src, image.alt));
        image.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                window.openPhotoPreview(image.src, image.alt);
            }
        });
    };
})();
