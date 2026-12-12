const multer = require("multer");

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const allowedMimeTypes = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES, files: 4, fields: 12, parts: 20 },
    fileFilter(_req, file, callback) {
        if (!allowedMimeTypes.has(file.mimetype)) {
            const error = new Error("Unsupported image type. Upload JPEG, JPG, PNG, or WebP files.");
            error.code = "UNSUPPORTED_IMAGE_TYPE";
            callback(error);
            return;
        }
        callback(null, true);
    }
});

function handleImageUpload(req, res, next) {
    imageUpload.array("photos", 4)(req, res, error => {
        if (!error) return next();
        if (error instanceof multer.MulterError) {
            if (error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ message: "Each photograph must be 2 MB or smaller." });
            if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") return res.status(400).json({ message: "A complaint can include no more than 4 photographs." });
            if (error.code === "LIMIT_PART_COUNT") return res.status(400).json({ message: "Too many upload fields." });
            return res.status(400).json({ message: "The photograph upload is invalid." });
        }
        if (error.code === "UNSUPPORTED_IMAGE_TYPE") return res.status(415).json({ message: error.message });
        return res.status(400).json({ message: "Unable to process the photograph upload." });
    });
}

function validateImageFile(file) {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
        throw Object.assign(new Error("The uploaded photograph is empty or invalid."), { status: 400 });
    }
    if (file.buffer.length > MAX_IMAGE_BYTES) {
        throw Object.assign(new Error("Each photograph must be 2 MB or smaller."), { status: 413 });
    }
    const bytes = file.buffer;
    let extension;
    let canonicalMime;
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        extension = "jpg";
        canonicalMime = "image/jpeg";
    } else if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        extension = "png";
        canonicalMime = "image/png";
    } else if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
        extension = "webp";
        canonicalMime = "image/webp";
    } else {
        throw Object.assign(new Error("The file content is not a supported JPEG, PNG, or WebP image."), { status: 415 });
    }
    if (file.mimetype && file.mimetype !== canonicalMime && !(canonicalMime === "image/jpeg" && file.mimetype === "image/jpg")) {
        throw Object.assign(new Error("The photograph content does not match its declared image type."), { status: 415 });
    }
    return { buffer: bytes, extension, mimeType: canonicalMime };
}

function validateImageFiles(files = []) {
    if (!Array.isArray(files) || files.length > 4) {
        throw Object.assign(new Error("A complaint can include no more than 4 photographs."), { status: 400 });
    }
    return files.map(validateImageFile);
}

module.exports = { MAX_IMAGE_BYTES, handleImageUpload, validateImageFiles };
