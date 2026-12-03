# Contributing to Ira

Thanks for helping improve **Ira** (`ira-assistant`)! Bug reports, focused fixes, tests, accessibility improvements, and documentation updates are always welcome.

> [!IMPORTANT]
> Before writing code, read [`AGENTS.md`](AGENTS.md) for this repo's exact code style, WhatsApp anti-ban/privacy invariants, UI, security, and testing rules, and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) to see where modules live.
> For security issues, **do not** open a public issue — report privately via [`SECURITY.md`](SECURITY.md).

---

## Before You Start

- **Found a bug?** Search existing issues first, then open a [bug report](../../issues/new?template=bug_report.yml).
- **Proposing a feature or refactor?** Open a [feature request](../../issues/new?template=feature_request.yml) first so we align on scope and architecture before investing time.
- **Small fixes** (typos, docs, broken links, isolated bugs with a regression test) can go straight to a pull request.
- Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Local Development

Full environment setup, env var reference, and troubleshooting live in [`docs/SETUP.md`](docs/SETUP.md). Quick summary:

```bash
git clone https://github.com/<your-username>/ira-assistant
cd ira-assistant
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev       # Next.js Command Center & API on http://localhost:3000
pnpm worker    # Baileys WhatsApp worker on http://localhost:4000
```

---

## Development Workflow

1. **Create a focused branch** from `main` (one logical change per PR):

   | Branch prefix | Use for |
   |---|---|
   | `feat/` | New feature (e.g. `feat/export-backup`) |
   | `fix/` | Bug fix (e.g. `fix/append-timestamp-parse`) |
   | `docs/` | Documentation updates |
   | `refactor/` | Internal cleanup without behavior change |
   | `test/` | Test coverage additions |
   | `chore/` | Tooling, CI, config, dependencies |

2. **Follow repo conventions** in [`AGENTS.md`](AGENTS.md) — keep files focused, validate inputs at boundaries with Zod, preserve strict owner-only and anti-ban invariants, and include tests covering happy paths + edge cases.
3. **Run all local checks** before pushing:

   ```bash
   pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e
   ```

4. **Open a pull request** targeting `main`:
   - Use the commit format for the PR title too, because the squash merge turns it into the commit on `main` (e.g. `✨ worker: add zero-trace message deletion sync`).
   - Fill out the PR template explaining **what** changed, **why**, and **how** it was verified.
   - Update docs, `.env.example`, or OpenAPI specs in the **same PR** when behavior changes.

---

## Automated PR Gates

Every pull request runs automated checks before it can be squash-merged into `main`:

| Check | What it enforces |
|---|---|
| **CI** | ESLint, Prettier check, `tsc --noEmit`, `next build`, Vitest unit/integration tests, and Playwright/Axe E2E |
| **CodeQL** | Static security analysis across TypeScript application and worker code |
| **Secret Scan** | Gitleaks check blocking committed tokens or credentials |
| **Dependency Review** | Blocks new high/critical CVEs and GPL-incompatible licenses |
| **Automated Review** | CodeRabbit checks adherence to `AGENTS.md`, maintainability, and edge cases |

> [!TIP]
> Never bypass failing checks by deleting tests, skipping suites, or adding `@ts-ignore` / lint suppressions. If an unrelated test fails, call it out explicitly in the PR description.

---

## AI-Assisted Contributions

Using AI coding assistants is fine, provided the contributor takes full ownership of the submission:

- You must understand every line in the diff and run the full local verification suite yourself.
- Submissions must follow [`AGENTS.md`](AGENTS.md) — no drive-by bloat, hallucinated APIs, fake metrics, or unverified refactors.
- Disclose significant AI assistance in the PR description if applicable.

---

## Commit Messages

Commits follow an emoji-prefixed format:

```text
<emoji> [#issue] [scope:] <message in present tense, lowercase>
```

| Emoji | Type | Example |
|---|---|---|
| ✨ | New feature | `✨ github: add reviewer swap detection` |
| 🐛 | Bug fix | `🐛 brain: fix first-person hindi verb sanitizer` |
| 🩹 | Small non-critical fix | `🩹 store: persist weekly memory compaction timestamp` |
| 🎊 | Improvement | `🎊 perf: cache contact book for 5m` |
| ♻️ | Refactor | `♻️ refactor: split store into redis-core and chats-store` |
| 📚 | Docs | `📚 docs: add architecture and deploy runbooks` |
| 🧪 | Tests | `🧪 tests: add zero-trace delete sync unit tests` |
| 🔨 | Chore / config | `🔨 add github funding and pr template` |
| 👷 | CI / workflows | `👷 add indexnow search indexing ping workflow` |
| 👆 | Dependency update | `👆 upgrade next dependency` |
| 🔒 | Security | `🔒 enforce timing-safe bridge secret comparison` |
| 💀 | Code deletion | `💀 remove legacy 3d mannequin assets` |

Breaking changes add `🚨 BREAKING CHANGE: <what breaks>` in the commit body.

---

## Pull Request Checklist

- [ ] Branch is up to date with `main`
- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` pass locally
- [ ] New logic/bugfixes include corresponding unit, integration, or regression tests
- [ ] Changes follow [`AGENTS.md`](AGENTS.md) (file structure, anti-ban/privacy invariants, security, and UI/a11y rules)
- [ ] Docs, `.env.example`, OpenAPI spec, and `CHANGELOG.md` updated where relevant
- [ ] PR title follows the commit format and the description explains **what** and **why**

PRs are reviewed promptly. Feedback is always about the code, never the person.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
