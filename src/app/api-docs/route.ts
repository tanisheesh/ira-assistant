import { SITE_URL } from "@/lib/site-url";

/** Pinned so a CDN release can't change what runs on this page without a reviewed bump. */
const SCALAR_VERSION = "1.86.1";
const TITLE = "API Reference | Ira";
const DESCRIPTION =
  "Interactive OpenAPI 3.1 reference for Ira: owner email OTP login, dashboard actions, reminders, Web Push, the WhatsApp webhook bridge and health checks.";

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${TITLE}</title>
    <meta name="description" content="${DESCRIPTION}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${SITE_URL}/api-docs" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Ira" />
    <meta property="og:title" content="${TITLE}" />
    <meta property="og:description" content="${DESCRIPTION}" />
    <meta property="og:url" content="${SITE_URL}/api-docs" />
    <meta property="og:image" content="${SITE_URL}/opengraph-image" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${TITLE}" />
    <meta name="twitter:description" content="${DESCRIPTION}" />
    <meta name="twitter:image" content="${SITE_URL}/twitter-image" />
    <meta name="theme-color" content="#09090B" />
  </head>
  <body>
    <noscript>
      <h1>Ira API Reference</h1>
      <p>
        The interactive reference needs JavaScript. The raw OpenAPI 3.1 spec is at
        <a href="/api/openapi.json">/api/openapi.json</a>.
      </p>
    </noscript>
    <script
      id="api-reference"
      data-url="/api/openapi.json"
      data-configuration='{"theme":"default","darkMode":true,"layout":"modern"}'
    ></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@${SCALAR_VERSION}"></script>
  </body>
</html>`;

export function GET() {
  return new Response(HTML, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
