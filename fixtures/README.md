# Fixture boards

Every file here is PII-free: fake people, fake companies, fake requisitions. No real name, email, phone number,
address, resume or answer is included, and nothing here was captured from a live submission.

The browser fixture suites (`tests/logic/<family>-fixture.test.ts`) serve these pages from a local `127.0.0.1`
board (`tests/logic/portal-fixture-server.ts`) and drive them with Camoufox. No test ever contacts a real ATS; the
only submit target is the fixture board's own `/api/submit` endpoint.

| Fixture | Where the shape comes from |
|---|---|
| `manatal/apply.html`, `manatal/application-form.json` | Overture `0f52307d:test/e2e/fixtures/forms/manatal/` — the rendered apply page and the form API body, with the real employer name replaced by a sample one. |
| `zoho-recruit/page.html`, `zoho-recruit/webform.json` | Modelled on Overture's recorded Zoho webform: the same section and field shape (`fields`, `attachmenttypes`, a `captcha` section, a `tabular` section), with invented ids, labels and an invented school. |
| `careerplug/apply.html`, `hireology/apply.html`, `softgarden/apply.html`, `join-com/apply.html` | The board's own form selector and control vocabulary from Overture's adapters and reader dictionaries, laid out as a representative server-rendered page. |
| `hiringthing/apply.html`, `isolved-hire/apply.html`, `applicantpro/apply.html`, `catsone/apply.html`, `onlyfy/apply.html` | Controls, labels, kinds and required flags match Overture `0f52307d:test/e2e/fixtures/batch4/<board>.form.json`; each page carries that board's own form root. |
| `paylocity/apply.html` | Paylocity's apply form selector and its standard controls (personal information, the sponsorship question, the privacy consent), as a representative page. |
| `softgarden/live-apply.html`, `onlyfy/live-apply.html`, `paylocity/live-apply.html`, `hiringthing/live-job.html` | Live apply shapes recorded on 2026-12-02 (issue #154), with invented tenants, ids and people: Softgarden's tenant form, onlyfy's client-rendered form, Paylocity's `#appDetailDiv` sections (its `input-select` country widget, work-history block and the address re-key from City/State/Zip to Locality/Administrative Area/Postal Code on Canada) and HiringThing's apply button plus the form React mounts (react-select country, `user.phoneCountry` dial code, the SMS opt-in the board enables). The two forms drive a fill-only test (`tests/logic/ats-live-wrong-fills.test.ts`) with the fake profile and no model. |
| `join-com/gate.html`, `isolved-hire/gate.html`, `applicantpro/gate.html` | The live person-only gates recorded on 2026-12-02 (issue #154): JOIN's security check/email sign-in, and the isolved Hire and ApplicantPro inline identity check. They carry no person's data. |
| `herp/apply.html` | HERP's embedded React props (`applyFormPage`, `applyForm`, `i18n`) and its `privacyPolicy` consent control, from Overture's HERP reader and adapter. Its confirmation copy is Japanese, so the suite proves HERP's own confirmation source. |
| `breezy/live.html`, `recruitee/live.html`, `careerplug/live.html`, `teamtailor/live.html`, `bamboohr/live.html` + `live-detail.json`, `jazzhr/live.html`, `pinpoint/live.html`, `ashby/live.html` | The control names, labels, kinds and widgets the boards served on 2026-12-02, recorded from their live application pages (issue #155) and stripped to invented people, companies and ids. These sit beside the older fixtures so both shapes stay covered. |

`fixture-runtime.js` is the small shared script that makes a fixture form behave like a board: it posts the form
to the fixture server and then shows the board's confirmation copy.

The fidelity check for each family is the owner's one real submission per family on the laptop after P9; these
fixtures prove the reader, filler, verifier, captcha signal and confirmation signal, not the live markup.
