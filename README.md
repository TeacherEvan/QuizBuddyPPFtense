# QuizBuddy Tense Trainer

A vanilla JavaScript (ES Modules) tense recognition game for English learners: practice past, present and future tense forms across three difficulty levels, with a 60-second Speed Run mode, streak scoring and grammar insights after every answer.

**Live app:** **https://quiz-buddy-pp-ftense.vercel.app**

The app lives in the nested [`QuizBuddyPPFtense/`](QuizBuddyPPFtense/) folder — that is the deployable static site (no build step). The root [`vercel.json`](vercel.json) rewrites every request into `QuizBuddyPPFtense/`, so the repo root itself contains only docs, CI config and the Vercel routing.

## Screenshots

![QuizBuddy welcome card](docs/screenshots/quizbuddy-home.png)

*Welcome card — the first thing a learner sees. The small link under "Credit: Teacher Evan" opens the support page in a new tab.*

## Run it locally

```bash
cd QuizBuddyPPFtense
npm ci          # dev dependencies (vitest, eslint, prettier)
npm test        # Vitest suite (jsdom)
npm run lint    # ESLint flat config
npm run verify  # format:check + lint + test (the CI gate)
npm run smoke   # headless-Chromium smoke test (layout, modes, SW cache)
npx serve .     # or: python3 -m http.server 8080
```

Open `http://localhost:8080` to play. Full feature list, architecture and data format: [`QuizBuddyPPFtense/README.md`](QuizBuddyPPFtense/README.md).

## Repository layout

```plaintext
QuizBuddyPPFtense/            # repo root
├── QuizBuddyPPFtense/        # THE APP — index.html, js/, css/, icons/, sw.js, tests
├── docs/                     # planning, audits and screenshots
│   ├── plans/                # ARCHITECTURE, REQUIREMENTS, TODO, debriefs
│   ├── audit/                # SECURITY, RISK, TRACEABILITY, surgical audit
│   └── screenshots/          # README images
├── .github/workflows/ci.yml  # format → lint → test → browser smoke
└── vercel.json               # routes root -> QuizBuddyPPFtense/
```

## Documentation

All project documentation lives in [`docs/`](docs/):

- [`docs/plans/ARCHITECTURE.md`](docs/plans/ARCHITECTURE.md) — how the app is put together
- [`docs/plans/REQUIREMENTS.md`](docs/plans/REQUIREMENTS.md) — scope and acceptance criteria
- [`docs/plans/TODO.md`](docs/plans/TODO.md) — open work
- [`docs/audit/SECURITY.md`](docs/audit/SECURITY.md) — security and dependency posture
- [`docs/audit/SURGICAL-AUDIT-2026-10-21.md`](docs/audit/SURGICAL-AUDIT-2026-10-21.md) — code audit
- [`QuizBuddyPPFtense/README.md`](QuizBuddyPPFtense/README.md) — app-level developer guide

## Support this project

QuizBuddy is free for every classroom. If it helps your learners, you can support development through the shared hub:

- **All options (card / EFT / more):** [shape-keeper.vercel.app/donate.html?game=quizbuddy](https://shape-keeper.vercel.app/donate.html?game=quizbuddy)
- **Ko-fi:** [ko-fi.com/et890601](https://ko-fi.com/et890601)
- **Wise:** [wise.com/pay/me/ewaldtb](https://wise.com/pay/me/ewaldtb)

## License

MIT — free for educational use.

**Credit:** Teacher Evan (Ewaldt Botha)
