const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");

const APP_ROOT = __dirname;
const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json; charset=utf-8"]],
  ["/icon.svg", ["icon.svg", "image/svg+xml"]],
  ["/sw.js", ["sw.js", "text/javascript; charset=utf-8"]],
  ["/static/app.js", ["static/app.js", "text/javascript; charset=utf-8"]],
  ["/static/billing.mjs", ["static/billing.mjs", "text/javascript; charset=utf-8"]],
  ["/static/style.css", ["static/style.css", "text/css; charset=utf-8"]],
  ["/config/newspapers.json", ["config/newspapers.json", "application/json; charset=utf-8"]],
]);

function sendError(response, status, message) {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(`${message}\n`);
}

function createServer() {
  return http.createServer(async (request, response) => {
    if (!["GET", "HEAD"].includes(request.method)) {
      sendError(response, 405, "Method not allowed.");
      return;
    }
    let requestUrl;
    try {
      requestUrl = new URL(request.url, `http://${request.headers.host || "127.0.0.1"}`);
    } catch {
      sendError(response, 400, "Invalid request URL.");
      return;
    }
    const staticFile = STATIC_FILES.get(requestUrl.pathname);
    if (!staticFile) {
      sendError(response, 404, "Not found.");
      return;
    }

    try {
      const [relativePath, contentType] = staticFile;
      const contents = await fs.readFile(path.join(APP_ROOT, relativePath));
      response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer",
      });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      console.error(error);
      sendError(response, 500, "Could not read the requested app asset.");
    }
  });
}

module.exports = { createServer };

if (require.main === module) {
  const port = Number(process.env.PORT || 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("PORT must be an integer between 1 and 65535.");
    process.exitCode = 1;
  } else {
    const server = createServer();
    server.on("error", (error) => {
      console.error(`Could not start PaperBilling preview server: ${error.message}`);
      process.exitCode = 1;
    });
    server.listen(port, "127.0.0.1", () => {
      console.log(`PaperBilling preview is available at http://127.0.0.1:${port}/`);
    });
  }
}
