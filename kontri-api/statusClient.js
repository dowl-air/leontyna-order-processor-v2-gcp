// Read-only Kontri SOAP calls relayed for the Vercel app, whose dynamic egress IP is not verified by Kontri.
// Uses the same `soap` library as the app so the relayed result objects keep the shape the app already parses.
const soap = require("soap");

const url = "https://api.kontri.pl:8866/KontriAPIservice.svc?wsdl";

// Kontri allows one request per 2000 ms; spacing is measured from the end of the previous response.
const SPACING_MS = 2200;
// A hung request must not block the queue indefinitely.
const QUEUE_RELEASE_MS = 60_000;

let lastRequestEnd = 0;
let queue = Promise.resolve();

function withSpacing(request) {
    let markStarted;
    const started = new Promise((resolve) => (markStarted = resolve));
    const run = queue.then(async () => {
        const wait = lastRequestEnd + SPACING_MS - Date.now();
        if (lastRequestEnd && wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        markStarted();
        try {
            return await request();
        } finally {
            lastRequestEnd = Date.now();
        }
    });
    queue = started.then(() => {
        let release;
        return Promise.race([
            run.catch(() => undefined),
            new Promise((resolve) => {
                release = setTimeout(() => {
                    lastRequestEnd = Date.now();
                    resolve();
                }, QUEUE_RELEASE_MS);
            }),
        ]).finally(() => clearTimeout(release));
    });
    return run;
}

async function loadClient() {
    const username = process.env.KONTRI_API_USER;
    const password = process.env.KONTRI_API_PASSWORD;
    const client = await soap.createClientAsync(url, {
        wsdl_headers: { Authorization: "Basic " + Buffer.from(username + ":" + password).toString("base64") },
    });
    client.setSecurity(new soap.BasicAuthSecurity(username, password));
    return client;
}

// The WSDL is loaded once per process and recreated after a failed load.
let clientPromise = null;
function getClient() {
    if (!clientPromise) {
        clientPromise = withSpacing(loadClient);
        clientPromise.catch(() => {
            clientPromise = null;
        });
    }
    return clientPromise;
}

function nonEmpty(value) {
    return (typeof value === "string" && value.trim() !== "") || (typeof value === "number" && Number.isFinite(value));
}

// Only these operations are relayed; each builds its SOAP arguments from an explicit field list.
const METHODS = {
    CheckStatus: () => ({}),
    GetOrderStatus: (body) => (nonEmpty(body.AltumOrderID) ? { AltumOrderID: body.AltumOrderID } : null),
    GetOrderStatusByRefNumber: (body) => (nonEmpty(body.RefNumber) ? { RefNumber: body.RefNumber } : null),
};

function buildArgs(method, body) {
    if (!Object.prototype.hasOwnProperty.call(METHODS, method)) return { error: "UNKNOWN_METHOD" };
    const args = METHODS[method](body && typeof body === "object" ? body : {});
    return args ? { args } : { error: "INVALID_ARGUMENTS" };
}

async function callKontri(method, args) {
    const client = await getClient();
    const [result] = await withSpacing(() => client[method + "Async"](args));
    return result ?? null;
}

module.exports = { buildArgs, callKontri };
