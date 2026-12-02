# Lever fixtures

PII-free fixtures for the P10 Lever adapter (`docs/SPEC.md` §16, §21). Every person, company, email and answer
is invented. The markup keeps Lever's shape (`form#application-form`, `.application-question` boxes with
`.application-label .text`, `.application-answer-alternative` options, a location autocomplete) so the reader,
filler and verifier meet the same widgets they meet on a live board.

| File | Covers |
|---|---|
| `standard.html` | Text, email, phone, location autocomplete, resume upload, textarea, radio, checkbox group, select |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The posting's thank-you page |
| `fixture-runtime.js` | The location suggestion list, as Lever renders it |

The tests serve these on `127.0.0.1` with a random port and never click Submit; no fixture points at a real
board.
