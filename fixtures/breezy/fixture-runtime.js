/**
 * The interactive half of the Breezy fixtures: a field revealed by a radio answer, as the board renders it.
 *
 * The markup is static; this script only adds the conditional behaviour. It never submits anything.
 */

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
