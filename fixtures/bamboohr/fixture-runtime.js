/**
 * The interactive half of the BambooHR fixtures: the careers page's "Apply for this job" button, which reveals the
 * application form, and a field revealed by an answered question.
 *
 * The markup is static; this script only adds the behaviour the real page renders. It never submits anything.
 */

const button = document.getElementById("apply-button");
const form = document.getElementById("applicationForm");

if (button !== null && form !== null) {
  button.addEventListener("click", () => {
    form.hidden = false;
    button.hidden = true;
  });
}

for (const wrapper of document.querySelectorAll("[data-show-when]")) {
  const [name, wanted] = (wrapper.dataset.showWhen || "").split(":");

  if (!name || !wanted) {
    continue;
  }

  const update = () => {
    const control = document.querySelector(`[name="${CSS.escape(name)}"]`);

    wrapper.hidden = control === null || control.value !== wanted;
  };

  for (const control of document.querySelectorAll(`[name="${CSS.escape(name)}"]`)) {
    control.addEventListener("change", update);
  }

  update();
}
