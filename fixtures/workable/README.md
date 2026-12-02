# Workable fixtures

PII-free fixtures for the P10 Workable adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer is invented. Workable publishes a posting's form as JSON, so prep reads the form definition over HTTP
and the tests exercise the rendered form in the browser.

| File | Covers |
|---|---|
| `standard.html` | Text, email, phone, resume upload, textarea, select, radio group, checkbox group |
| `form.json` | The `GET /api/v1/jobs/{id}/form` response, with structural fields dropped |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |

The tests serve these on `127.0.0.1` and never click Submit; no fixture points at a real board.
