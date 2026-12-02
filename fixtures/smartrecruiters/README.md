# SmartRecruiters fixtures

PII-free fixtures for the P10 SmartRecruiters adapter (`docs/SPEC.md` §16, §21). Every person, company, email
and answer is invented. SmartRecruiters serves the application form in its first HTML response, so prep reads it
over HTTP and the tests exercise the rendered form in the browser.

| File | Covers |
|---|---|
| `standard.html` | Text, email, phone, resume upload, textarea, select, radio group under a fieldset legend, checkbox group |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |

The tests serve these on `127.0.0.1` and never click Submit; no fixture points at a real board.
