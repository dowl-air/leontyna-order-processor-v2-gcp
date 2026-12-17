const crypto = require("crypto");
const express = require("express");
const cors = require("cors");

const sendOrdersRouter = require("./routes/sendOrders");
const kontriRouter = require("./routes/kontri");

const app = express();
app.use(express.json());
app.use(cors());

const port = 8080;

// Optional shared secret: when KONTRI_PROXY_TOKEN is set, every API call needs `Authorization: Bearer <token>`.
function requireToken(req, res, next) {
    const token = process.env.KONTRI_PROXY_TOKEN;
    if (!token) return next();
    const received = Buffer.from(req.get("authorization") || "");
    const expected = Buffer.from("Bearer " + token);
    if (received.length === expected.length && crypto.timingSafeEqual(received, expected)) return next();
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Unauthorized." } });
}

app.use("/api/sendOrder", requireToken, sendOrdersRouter);
app.use("/api/kontri", requireToken, kontriRouter);

if (require.main === module) {
    app.listen(port, () => {
        console.log("Server is running on port " + port);
    });
}

module.exports = app;
