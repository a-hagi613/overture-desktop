# Gem fixtures

PII-free HTML fixtures for the Gem adapter (`docs/SPEC.md` §16, §21). Every person, company, email and answer
here is invented.

Re-recorded from Gem's current live job page: the guest application opens in a modal when the person chooses
"Apply without saving", the fields carry no name or id, their labels are spans inside each field wrapper, the
required marker is an asterisk in the label, and the two uploads are hidden file inputs.

| File | Covers |
|---|---|
| `apply.html` | The job page and its application modal: name-less text fields with label spans, the resume and cover-letter uploads, and the "Apply without saving" button that opens it |
| `custom-fields.html` | A form-shaped page with a native select, radio group, checkbox group and a conditional field |
| `captcha.html` | A visible hCaptcha widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The modal opening and the conditional reveal, as the board renders them |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
