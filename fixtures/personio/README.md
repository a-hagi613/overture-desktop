# Personio fixtures

PII-free fixtures for the P10 Personio adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer is invented. Personio serves the whole application form in its first HTML response at `/job/{id}/apply`,
so prep reads it over HTTP and the tests exercise the rendered form in the browser.

| File | Covers |
|---|---|
| `standard.html` | Profile fields, `documents.cv` upload, date, select, radio group, checkbox group and textarea |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |

The tests serve these on `127.0.0.1` and never click Submit; no fixture points at a real board.
