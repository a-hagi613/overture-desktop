/**
 * The interactive half of the Pinpoint fixtures: a field revealed by an answered select, as the board renders it.
 *
 * The markup is static; this script only adds the conditional behaviour. It never submits anything.
 */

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
