# Pinpoint fixtures

PII-free HTML fixtures for the P11 Pinpoint adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer here is invented.

Pinpoint serves the posting at `/postings/{uuid}` and the application form at `/postings/{uuid}/applications/new`,
server-rendered with Rails' `application_form[application][…]` control names. The fixture keeps that shape, with a
newsletter form beside the application form so the reader's fail-closed choice of form is exercised.

| File | Covers |
|---|---|
| `apply.html` | The application page: candidate fields, LinkedIn, resume upload, cover letter and one custom question, beside a newsletter decoy |
| `custom-fields.html` | Radio group, checkbox group and a conditional field |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The conditional reveal, as the board renders it |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
