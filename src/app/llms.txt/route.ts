const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL ?? "https://ira.tanisheesh.in").replace(
  /\/$/,
  ""
);

const LLMS_TXT = `# Ira — Owner-Only Personal WhatsApp AI Assistant

> Always-on, owner-only WhatsApp AI assistant with split-brain Claude Haiku 4.5 + Groq intelligence, Whisper voice transcription, vision analysis, long-term memory, Zero-Trace WhatsApp delete sync, GitHub PR automation, and 6-layer anti-ban protection.

## Key Pages

- [Home / Command Center](${SITE_URL}/): Owner-authenticated web console and system overview for Ira.
- [API Docs](${SITE_URL}/api-docs): Interactive OpenAPI 3.1 reference powered by Scalar.
- [OpenAPI Spec](${SITE_URL}/api/openapi.json): Machine-readable OpenAPI 3.1 JSON specification.
- [Health Check](${SITE_URL}/api/health): Live JSON health endpoint for uptime monitoring.
- [Privacy Policy](${SITE_URL}/privacy): Data minimization, Zero-Trace delete sync, third-party processors, and contact details.
- [Terms of Use](${SITE_URL}/terms): Acceptable use terms and GPL-3.0 open-source licensing.

## Source & Author

- [GitHub Repository](https://github.com/tanisheesh/ira-assistant): Source code, architecture docs, ADRs, and issue tracker.
- [Author — Tanish Poddar](https://tanisheesh.in): Portfolio and contact (hi@tanisheesh.in).
- [Sponsor](https://github.com/sponsors/tanisheesh): Support ongoing open-source maintenance.
`;

export function GET() {
  return new Response(LLMS_TXT, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
