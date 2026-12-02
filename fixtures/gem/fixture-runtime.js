/**
 * The interactive half of the Gem fixtures: the application modal "Apply without saving" opens, and a field
 * revealed by an answered radio, as the board renders it.
 *
 * The markup is static; this script only adds the behaviour. It never submits anything.
 */

for (const button of document.querySelectorAll("[data-testid='apply-without-saving']")) {
  button.addEventListener("click", () => {
    const container = document.querySelector("[class*='formContainer-']");

    if (container instanceof HTMLElement) {
      container.hidden = false;
      container.querySelector("input")?.focus();
    }
  });
}

for (const wrapper of document.querySelectorAll("[data-show-when]")) {
  const [name, wanted] = (wrapper.dataset.showWhen || "").split(":");

  if (!name || !wanted) {
    continue;
  }

  const update = () => {
    const checked = document.querySelector(
      `input[name="${CSS.escape(name)}"]:checked`,
    );

    wrapper.hidden = checked === null || checked.value !== wanted;
  };

  for (const radio of document.querySelectorAll(`input[name="${CSS.escape(name)}"]`)) {
    radio.addEventListener("change", update);
  }

  update();
}
