const jwt = require("jsonwebtoken");

function verifyToken(req, res, next) {
    const token = req.cookies.token;

    if (!token) {
        return res.status(401).json({
            message: "Please login first"
        });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
        const userId = Number(decoded.user_id);
        if (!Number.isSafeInteger(userId) || userId <= 0 || !["CITIZEN", "ADMIN", "STAFF"].includes(decoded.role)) {
            return res.status(401).json({ message: "Invalid or expired login session" });
        }
        req.user = { user_id: userId, role: decoded.role };

        next();
    } catch (error) {
        return res.status(401).json({
            message: "Invalid or expired login session"
        });
    }
}

module.exports = verifyToken;
