# JazzHR fixtures

PII-free HTML fixtures for the P11 JazzHR adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer here is invented.

JazzHR serves its hosted application form in the first HTML response. The fixture keeps the live page's shape: a
`form#form_submit_new_resume` inside `#resumator-application-form`, `resumator-*` control names, the resume upload
and a cover-letter textarea, plus the questionnaire controls the employer configured.

| File | Covers |
|---|---|
| `apply.html` | The apply page: candidate fields, resume upload, cover letter, a dropdown, a questionnaire dropdown and a questionnaire textarea |
| `custom-fields.html` | Radio group, checkbox group and a conditional field |
| `captcha.html` | A visible reCAPTCHA widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The conditional reveal, as the board renders it |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
