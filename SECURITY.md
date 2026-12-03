# Security Policy

> [!IMPORTANT]
> **Never open a public GitHub issue, discussion, or pull request for a suspected security vulnerability.** Always report vulnerabilities privately through GitHub Security Advisories or email below.

---

## Supported Versions

Only the latest code on `main` (and the active deployment at [https://ira.tanisheesh.in](https://ira.tanisheesh.in)) receives security updates.

| Branch / Release | Security Updates |
|---|---|
| Latest (`main`) | ✅ Supported |
| Older commits / tags | ❌ Not supported — upgrade to latest |

---

## Reporting a Vulnerability

Report suspected vulnerabilities through either private channel:

1. **GitHub Security Advisories (preferred):** [Security → Report a vulnerability](../../security/advisories/new)
2. **Email:** [hi@tanisheesh.in](mailto:hi@tanisheesh.in) with subject `Security: Ira`

Include enough detail to reproduce and verify the issue quickly:

- Affected endpoint, file path, or live URL
- Clear step-by-step reproduction instructions or minimal proof of concept
- Assessed impact (data exposed, auth bypassed, privilege escalated, or execution achieved)
- Suggested remediation or patch, if you have one (optional)

---

## Response SLAs by Severity

| Severity | Examples | Initial Acknowledgement | Triage & Severity Confirmation | Target Remediation |
|---|---|---|---|---|
| **Critical** | RCE, auth bypass, secret exposure, owner-only bypass | Within **24 hours** | Within **48 hours** | Expedited patch & redeploy |
| **High** | Stored XSS, SSRF, broken bridge auth, prompt-injection tool hijack | Within **72 hours** | Within **5 days** | Priority patch release |
| **Medium** | CSRF on non-critical state, rate-limit bypass, info leak | Within **72 hours** | Within **7 days** | Scheduled fix release |
| **Low** | Hardening improvements, minor header/config gaps | Within **7 days** | Within **14 days** | Included in next routine update |

---

## Automated Security Controls

This repository runs continuous automated checks to reduce attack surface before code ships:

| Layer | Control |
|---|---|
| **Static Analysis (SAST)** | GitHub CodeQL scans on pull requests, pushes to `main`, and weekly schedule (`security-extended,security-and-quality`) |
| **Secret Prevention** | Gitleaks workflow + GitHub Secret Scanning & Push Protection |
| **Supply Chain** | Dependency Review PR gate (blocking high/critical CVEs & incompatible licenses) + automated Renovate (`Yantra [bot]`) updates + pnpm `overrides` in `pnpm-workspace.yaml` pinning patched transitive packages (`ws`, `cross-spawn`) |
| **Runtime Hardening** | Strict owner-only WhatsApp gate (`fromMe === true`), allowlisted Email OTP (identical answers for unknown emails, the resend cooldown and every verify failure; single-use codes consumed atomically) + HMAC-SHA256 HttpOnly cookie with server-side logout revocation (fails closed when Redis can't be read), dedicated production `AUTH_SECRET`, fail-closed header-only `BRIDGE_SECRET` (`crypto.timingSafeEqual`), QStash `Upstash-Signature` verification, WhatsApp creds/Signal keys encrypted at rest in Redis (AES-256-GCM, fail closed), auth before body parsing, per-action Zod validation at every API/worker/LLM boundary, Upstash fixed-window rate limiting keyed on the platform-set client IP, SSRF allowlists for Web Push and GitHub pagination, prototype-pollution guards (`isSafeRecordKey`), and CSP + 5 HTTP security headers in `vercel.json` |

---

## Scope

### In Scope

- Source code and build/workflow configuration in `tanisheesh/ira-assistant`
- The live deployment at [https://ira.tanisheesh.in](https://ira.tanisheesh.in)
- Owner OTP authentication, session signing, `/api/*` route handlers, worker HTTP bridge authentication, input validation, LLM prompt-injection boundaries, and Zero-Trace delete sync
- The worker's authenticated `POST /heal-session` and its public `GET /health` (which must never expose secrets, owner identifiers or message content)
- Known accepted risk: the CSP still allows `'unsafe-inline'` scripts because Next.js inlines its RSC bootstrap; a nonce-based CSP needs middleware and is tracked as future hardening

### Out of Scope

- Vulnerabilities solely in upstream third-party infrastructure (Vercel, Render, Upstash, OpenRouter, Groq, GitHub, WhatsApp/Baileys) — report those directly to the vendor
- Denial-of-service, volumetric load testing, or resource exhaustion against free-tier deployments
- Social engineering, phishing, or physical attacks
- Unverified scanner output without a concrete, demonstrated exploit or impact

---

## Coordinated Disclosure & Safe Harbor

- **Coordinated Disclosure:** Once a report is confirmed, we coordinate a fix in a private GitHub Security Advisory branch before public disclosure (targeting disclosure within **90 days** or upon patch release, whichever comes first). Reporters are credited in the advisory and release notes unless they prefer anonymity.
- **Safe Harbor:** Security research conducted in good faith under this policy — avoiding access to, modification of, or destruction of private chat data and avoiding service degradation — is considered authorized. We will not pursue legal action against researchers who follow these guidelines.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
