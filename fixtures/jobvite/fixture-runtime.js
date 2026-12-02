/**
 * The interactive half of the Jobvite fixtures: the data-consent gate that reveals the application form, and the
 * attached-resume list the board renders after an upload.
 *
 * The markup is static; this script only adds the behaviour the real page renders. It never submits anything.
 */

const consent = document.getElementById("jv-consent-accept");
const form = document.getElementById("applyForm");

if (consent !== null && form !== null) {
  consent.addEventListener("click", () => {
    form.hidden = false;
    consent.closest("form")?.setAttribute("hidden", "");
  });
}

const resumeInput = document.getElementById("file-input-0");
const resumeList = document.getElementById("attachResume-list");

if (resumeInput !== null && resumeList !== null) {
  resumeInput.addEventListener("change", () => {
    const [file] = [...(resumeInput.files ?? [])];

    resumeList.replaceChildren();

    if (file === undefined) {
      return;
    }

    const item = document.createElement("li");

    item.textContent = file.name;
    resumeList.append(item);
  });
}
