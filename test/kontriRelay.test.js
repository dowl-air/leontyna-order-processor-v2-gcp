const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");

// Replace the soap module before the app loads it, so no request ever reaches Kontri.
const calls = [];
const state = { loads: 0, failLoad: false, failCall: null };
require.cache[require.resolve("soap")] = {
    exports: {
        BasicAuthSecurity: class {},
        createClientAsync: async () => {
            state.loads++;
            if (state.failLoad) throw new Error("wsdl down");
            const method = (name) => async (args) => {
                calls.push([name, args]);
                if (state.failCall) throw state.failCall;
                return [{ [name + "Result"]: { Code: 200, Args: args } }];
            };
            return {
                setSecurity() {},
                CheckStatusAsync: method("CheckStatus"),
                GetOrderStatusAsync: method("GetOrderStatus"),
                GetOrderStatusByRefNumberAsync: method("GetOrderStatusByRefNumber"),
            };
        },
    },
};

process.env.KONTRI_API_USER = "relay-user";
process.env.KONTRI_API_PASSWORD = "relay-password";
const app = require("../server");

let server;
let base;
const ready = new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
        base = "http://127.0.0.1:" + server.address().port;
        resolve();
    });
});
after(() => server.close());

beforeEach(() => {
    calls.length = 0;
    state.failLoad = false;
    state.failCall = null;
    delete process.env.KONTRI_PROXY_TOKEN;
});

async function post(path, body, headers = {}) {
    await ready;
    const response = await fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
}

// Runs first: a successful load is cached for the rest of the process.
test("reloads the WSDL after a failed load", async () => {
    const loads = state.loads;
    state.failLoad = true;
    assert.equal((await post("/api/kontri/CheckStatus", {})).status, 502);
    state.failLoad = false;
    assert.equal((await post("/api/kontri/CheckStatus", {})).status, 200);
    assert.equal(state.loads, loads + 2);
});

test("relays allowed methods with only their explicit arguments", async () => {
    const reference = await post("/api/kontri/GetOrderStatusByRefNumber", { RefNumber: "abc", extra: "x" });
    assert.equal(reference.status, 200);
    assert.deepEqual(reference.body, { result: { GetOrderStatusByRefNumberResult: { Code: 200, Args: { RefNumber: "abc" } } } });
    const order = await post("/api/kontri/GetOrderStatus", { AltumOrderID: "123" });
    assert.deepEqual(order.body.result.GetOrderStatusResult.Args, { AltumOrderID: "123" });
    const status = await post("/api/kontri/CheckStatus", {});
    assert.ok(status.body.result.CheckStatusResult);
    assert.deepEqual(
        calls.map(([name]) => name),
        ["GetOrderStatusByRefNumber", "GetOrderStatus", "CheckStatus"],
    );
});

test("rejects unknown methods and missing arguments without calling Kontri", async () => {
    assert.equal((await post("/api/kontri/AddOrder", {})).status, 404);
    assert.equal((await post("/api/kontri/toString", {})).status, 404);
    assert.equal((await post("/api/kontri/GetOrderStatusByRefNumber", { RefNumber: " " })).status, 400);
    assert.equal((await post("/api/kontri/GetOrderStatus", {})).status, 400);
    assert.equal(calls.length, 0);
});

test("returns a sanitized 502 error without credentials", async () => {
    const failure = new Error("Request failed relay-password Basic abcdef <html>secret</html>");
    failure.response = { status: 403, headers: { authorization: "x" } };
    state.failCall = failure;
    const response = await post("/api/kontri/CheckStatus", {});
    assert.equal(response.status, 502);
    assert.deepEqual(response.body, {
        error: { name: "Error", code: "HTTP_403", message: "Request failed [redacted] Basic [redacted] [content omitted]" },
    });
});

test("requires the bearer token when configured", async () => {
    process.env.KONTRI_PROXY_TOKEN = "shared-token";
    assert.equal((await post("/api/kontri/CheckStatus", {})).status, 401);
    assert.equal((await post("/api/kontri/CheckStatus", {}, { Authorization: "Bearer wrong" })).status, 401);
    assert.equal((await post("/api/sendOrder", {})).status, 401);
    assert.equal((await post("/api/kontri/CheckStatus", {}, { Authorization: "Bearer shared-token" })).status, 200);
});
