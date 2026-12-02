# BambooHR fixtures

PII-free HTML and JSON fixtures for the P11 BambooHR adapter (`docs/SPEC.md` §16, §21). Every person, company,
email and answer here is invented. The markup keeps BambooHR's shape — a careers page whose `#applicationForm`
carries the application fields with camel-case names, a resume upload beside a cover-letter upload, and the
employer's custom questions under `customQuestionAnswers.*` — so the reader, filler and verifier meet the same
controls they meet on a live board.

| File | Covers |
|---|---|
| `apply.html` | The careers page with the application form: text, email, phone, select, textarea, two uploads, two custom questions |
| `job-page.html` | A careers page that reveals the form behind its "Apply for this job" button |
| `detail.json` | The posting's `/careers/{id}/detail` response, which prep reads over HTTP |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The Apply button behaviour, as the board renders it |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
