# Greenhouse fixtures

PII-free HTML and JSON fixtures for the P8 Greenhouse adapter (`docs/SPEC.md` §16, §21). Every person, company,
email and answer here is invented; nothing was copied from a real applicant. The forms keep Greenhouse's markup
shape (`form#application-form`, labels with a star marker, React-Select style comboboxes) so the filler and
verifier meet the same widgets they meet on a live board.

| File | Covers |
|---|---|
| `standard.html` | Text inputs, email, phone, optional textarea, resume upload |
| `custom-fields.html` | Native select, radio groups, checkbox group, custom combobox, conditional visa field |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `job-page.html` | A description page whose Apply link leads to the form |
| `fixture-runtime.js` | Combobox behaviour and conditional reveal, as a real board renders them |
| `board.json` | `GET /v1/boards/{token}/jobs` response |
| `job-content.json` | `GET /v1/boards/{token}/jobs/{id}` response |
| `questions.json` | Hosted form metadata (`?questions=true`) covering every field type |
| `questions-empty.json` | A posting with no questions |

`tests/logic/greenhouse-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake
submit. Tests never click Submit, and no fixture points at a real board.
