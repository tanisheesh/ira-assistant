# Accessibility Statement — Ira

**Ira** is committed to providing an accessible experience for all users, including people navigating with keyboards, screen readers, zoom, or reduced-motion preferences.

---

## Conformance Target

We aim to conform to **WCAG 2.1 Level AA** across all core user workflows on [https://ira.tanisheesh.in](https://ira.tanisheesh.in).

---

## Supported Environments

| Category | Supported Targets |
|---|---|
| **Desktop Browsers** | Latest Chromium (Chrome / Edge), Firefox, and Safari (`1280px+`) |
| **Mobile Viewports** | Modern iOS Safari and Android Chrome (`375px+`, zero horizontal scroll) |
| **Input & Navigation** | Full keyboard navigation (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape` on dialogs/drawers) with visible `focus-visible` rings |
| **Assistive Technology** | Semantic HTML landmarks (`<main>`, `<nav>`, `<header>`, `<footer>`), labeled form controls, and ARIA live regions (`aria-live="polite"`) for health status and toasts |

---

## Built-In Practices & Testing

- **Semantic structure & contrast:** Obsidian dark theme tokens (`#09090B` canvas, `#F5F4F0` primary text, `#B4B2AC` secondary text, `#E8925A` accent) target WCAG AA contrast ratios (≥ 4.5:1 normal text, ≥ 3:1 large text and UI controls).
- **Predictable async states:** Loading skeletons (`DashboardSkeleton`, `TabSkeleton`, announced with `role="status"` + `aria-busy`), empty states with a next action (`EmptyState`), success toasts (`role="status"`), error toasts and load failures (`role="alert"`, with **Retry**), and error banners (`ErrorBanner`) announce status without trapping keyboard focus or causing layout shift.
- **Dialogs & controls:** The action dialog traps Tab focus, returns focus to the control that opened it and labels its prompt input; toggles and filter chips expose `aria-pressed`; System Pulse bars are `progressbar`s; touch targets are at least 40px on mobile.
- **Automated verification:** Playwright + `@axe-core/playwright` checks run against `375px` and `1280px` viewports on `/`, `/privacy`, `/terms`, the `404` page, every authenticated dashboard tab and the Ask Ira console in CI, blocking critical and serious WCAG violations, console errors, 5xx responses and horizontal overflow before merging.

---

## Known Limitations

| Area | Limitation | Planned Mitigation / Workaround |
|---|---|---|
| **WhatsApp QR Pairing Image** | QR pairing relies on visual scanning by the WhatsApp mobile camera | Alt text clearly identifies the QR code and the terminal worker outputs pairing status; persistent Redis auth means pairing is normally a one-time setup |
| **Interactive Scalar API Reference (`/api-docs`)** | Rendered by the third-party `@scalar/api-reference` viewer | Machine-readable OpenAPI 3.1 JSON is always directly accessible at `/api/openapi.json` |

---

## Reporting Accessibility Barriers

If you encounter an accessibility barrier on **Ira**, please let us know so we can fix it:

1. **GitHub Issue:** [Open a bug report](../../issues/new?template=bug_report.yml) mentioning the page URL, browser/assistive tech used, and barrier encountered.
2. **Email:** [hi@tanisheesh.in](mailto:hi@tanisheesh.in) with the subject `Accessibility: Ira`.

We aim to acknowledge accessibility reports within **5 business days** and prioritize fixes that block core navigation or content access.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
