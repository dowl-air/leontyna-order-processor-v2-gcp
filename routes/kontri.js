const express = require("express");
const { buildArgs, callKontri } = require("../kontri-api/statusClient");

const router = express.Router();

function sanitize(text) {
    let value = String(text);
    const user = process.env.KONTRI_API_USER;
    const password = process.env.KONTRI_API_PASSWORD;
    const secrets = [password, user, user && password ? Buffer.from(user + ":" + password).toString("base64") : ""];
    for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) value = value.split(secret).join("[redacted]");
    return value
        .replace(/\b(Basic|Bearer)\s+\S+/gi, "$1 [redacted]")
        .replace(/<[^>]+>[\s\S]*/g, "[content omitted]")
        .replace(/[\r\n\t]/g, " ")
        .slice(0, 500);
}

// Only the error name, a code and a sanitized message leave the server; never headers, bodies or stacks.
function describeError(error) {
    const status = error && error.response && error.response.status;
    const code = error && typeof error.code === "string" ? error.code : status ? "HTTP_" + status : undefined;
    return {
        name: sanitize((error && error.name) || "Error"),
        ...(code ? { code: sanitize(code) } : {}),
        message: sanitize((error && error.message) || "Kontri request failed."),
    };
}

router.post("/:method", async (req, res) => {
    const method = req.params.method;
    const { args, error } = buildArgs(method, req.body);
    if (error === "UNKNOWN_METHOD") return res.status(404).json({ error: { code: error, message: "Unknown Kontri method." } });
    if (error) return res.status(400).json({ error: { code: error, message: "Invalid Kontri method arguments." } });
    try {
        res.json({ result: await callKontri(method, args) });
    } catch (failure) {
        const details = describeError(failure);
        console.error("Kontri relay error", { method, ...details });
        res.status(502).json({ error: details });
    }
});

module.exports = router;
