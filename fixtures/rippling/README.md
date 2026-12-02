# Rippling fixtures

PII-free HTML fixtures for the P11 Rippling adapter (`docs/SPEC.md` §16, §21). Every person, company, email and
answer here is invented.

Rippling renders its application form client-side, inside a React form with a stable `data-testid`. Its selects are
ARIA comboboxes rather than native `<select>` elements, so the application page keeps one combobox (with the listbox
its script renders) beside the native and grouped controls.

| File | Covers |
|---|---|
| `apply.html` | The application form: text, email, phone, a native select, an ARIA combobox, a radio group, a checkbox group and the resume upload, beside a decoy form |
| `custom-fields.html` | Native select, radio group, checkbox group and a conditional field |
| `captcha.html` | A visible Cloudflare Turnstile widget that must stop a submit |
| `confirmation.html` | The board's thank-you page |
| `fixture-runtime.js` | The combobox and the conditional reveal, as the board renders them |

`tests/logic/bundle-b-fixture-server.ts` serves them on `127.0.0.1` with a random port and records a fake submit.
Tests never click Submit, and no fixture points at a real board.
