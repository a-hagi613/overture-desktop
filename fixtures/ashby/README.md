# Ashby fixtures

PII-free fixtures for the P10 Ashby adapter (`docs/SPEC.md` §16, §21). Every person, company, email and answer
is invented. Ashby renders its form in React inside `.ashby-job-posting-right-pane`, so prep reads the form
definition from the `ApiJobPosting` GraphQL response and the tests exercise the rendered widgets in the browser.

| File | Covers |
|---|---|
| `standard.html` | Text, email, phone, yes/no button pair, radio group, checkbox group, select, textarea, resume upload and an autofill dropzone that must never receive the resume |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `form.json` | The `ApiJobPosting` response, with hidden and unsupported fields dropped |
| `fixture-runtime.js` | The yes/no button pair, as Ashby renders it |

The tests serve these on `127.0.0.1` and never click Submit; no fixture points at a real board.
