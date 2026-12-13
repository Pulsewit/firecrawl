// Route-level auth tests for server.js. Needs this folder's dependencies:
//   PUPPETEER_SKIP_DOWNLOAD=1 npm install && npm test
// No browser is launched: every request here is answered before scrape()
// reaches the browser.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

const TOKEN = "test-internal-token-value";
process.env.INTERNAL_WORKER_TOKEN = TOKEN;
const { app } = require("./server.js");

let server;
let base;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

function post(path, body, headers = {}) {
  return fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("POST /scrape without a token is 401", async () => {
  const res = await post("/scrape", { url: "https://example.com" });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "unauthorized" });
});

test("POST /scrape with a wrong Bearer token is 401", async () => {
  const res = await post(
    "/scrape",
    { url: "https://example.com" },
    { authorization: "Bearer wrong" },
  );
  assert.equal(res.status, 401);
});

test("POST /scrape with the Bearer token passes auth", async () => {
  // No url: the route runs and answers without opening a browser.
  const res = await post("/scrape", {}, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { error: "url required" });
});

test("POST /scrape with x-internal-token or body.internalToken passes auth", async () => {
  const viaHeader = await post("/scrape", {}, { "x-internal-token": TOKEN });
  assert.equal(viaHeader.status, 200);
  const viaBody = await post("/scrape", { internalToken: TOKEN });
  assert.equal(viaBody.status, 200);
});

test("POST /scrape refuses internal targets even with a valid token", async () => {
  for (const url of [
    "http://127.0.0.1:3003/health",
    "http://169.254.169.254/latest/meta-data/",
  ]) {
    const res = await post(
      "/scrape",
      { url },
      { authorization: `Bearer ${TOKEN}` },
    );
    assert.equal(res.status, 400, url);
    assert.equal((await res.json()).pageStatusCode, null);
  }
});

test("/linkedin/search accepts the Bearer header and rejects no token", async () => {
  const res = await post(
    "/linkedin/search",
    { keyword: "x" },
    { authorization: `Bearer ${TOKEN}` },
  );
  assert.equal(res.status, 400); // past auth, stopped by keyword validation
  const denied = await post("/linkedin/search", { keyword: "Truecaller" });
  assert.equal(denied.status, 401);
});
