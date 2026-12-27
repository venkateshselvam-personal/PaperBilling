const assert = require("node:assert/strict");
const test = require("node:test");
const { createServer } = require("../server");

test("static preview serves the app but never exposes customer data or write APIs", async (t) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /BROWSER-BASED BILLING/);

  const publicationResponse = await fetch(`${baseUrl}/config/newspapers.json`);
  assert.equal(publicationResponse.status, 200);
  assert.equal(Array.isArray(await publicationResponse.json()), true);

  const customerFile = await fetch(`${baseUrl}/config/customers.json`);
  assert.equal(customerFile.status, 404);

  const writeRequest = await fetch(`${baseUrl}/api/customers`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: "[]",
  });
  assert.equal(writeRequest.status, 405);
});
