/**
 * The interactive half of the Lever fixtures: the location autocomplete.
 *
 * The markup is static; this script only adds the behavior Lever renders, so the filler meets the same widget
 * it meets on the live site. It never submits anything.
 */

const setupLocation = (input) => {
  const results = input.parentElement?.querySelector(".dropdown-results");

  if (!(results instanceof HTMLElement)) {
    return;
  }

  const suggestions = () =>
    (input.dataset.options || "")
      .split("|")
      .map((value) => value.trim())
      .filter((value) => value !== "")
      .filter((value) => value.toLowerCase().includes(input.value.toLowerCase()));

  const show = () => {
    results.replaceChildren();

    for (const label of suggestions()) {
      const item = document.createElement("div");
      item.className = "dropdown-location";
      item.textContent = label;
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        input.value = label;

        const backing = input.parentElement?.querySelector("input[name='selectedLocation']");
        if (backing instanceof HTMLInputElement) {
          // Real Lever stores the picked suggestion as JSON while the visible input keeps its label.
          backing.value = JSON.stringify({ id: `fixture-${label}`, name: label });
        }

        results.hidden = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      results.append(item);
    }

    results.hidden = false;
  };

  input.addEventListener("focus", show);
  input.addEventListener("input", show);

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Node) || !results.contains(event.target)) {
      results.hidden = true;
    }
  });
};

for (const input of document.querySelectorAll("input.location-input")) {
  setupLocation(input);
}
