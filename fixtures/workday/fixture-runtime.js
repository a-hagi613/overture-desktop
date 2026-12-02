/**
 * The interactive half of the Workday fixtures: a Workday-style listbox combobox.
 *
 * Workday renders some controls (country, phone device type) as a text input with `role="combobox"` that
 * reveals a listbox of options. This script adds exactly that behaviour so the filler and verifier meet the
 * same widget on the fixture as on the live site. It never submits anything.
 */

const closeListbox = (field, listbox) => {
  listbox.hidden = true;
  field.setAttribute("aria-expanded", "false");
};

const openListbox = (field, listbox) => {
  listbox.hidden = false;
  field.setAttribute("aria-expanded", "true");
};

for (const field of document.querySelectorAll("[role='combobox']")) {
  const listboxId = field.getAttribute("aria-controls");
  const listbox =
    listboxId === null ? null : document.getElementById(listboxId);

  if (listbox === null) {
    continue;
  }

  field.addEventListener("click", () => {
    openListbox(field, listbox);
  });

  field.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openListbox(field, listbox);
    }

    if (event.key === "Escape") {
      closeListbox(field, listbox);
    }
  });

  for (const option of listbox.querySelectorAll("[role='option']")) {
    option.addEventListener("click", () => {
      field.value = option.textContent.replaceAll(/\s+/gu, " ").trim();
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      closeListbox(field, listbox);
    });
  }
}

/**
 * A Workday tenant's final step posts the application and shows its confirmation page. The fixture records the
 * fake post on the local tenant and then opens the confirmation, so the executor's submit path is exercised
 * without ever reaching a real board.
 */
const submitButton = document.querySelector(
  '[data-automation-id="fixture-submit"]',
);

if (submitButton !== null) {
  submitButton.addEventListener("click", async () => {
    const values = new URLSearchParams();

    for (const field of document.querySelectorAll("input, textarea, select")) {
      if (!(field instanceof HTMLInputElement)) {
        continue;
      }

      if (field.name === "" || field.type === "file") {
        continue;
      }

      if (
        (field.type === "checkbox" || field.type === "radio") &&
        !field.checked
      ) {
        continue;
      }

      values.append(field.name, field.value);
    }

    await fetch("/apply/submit", { body: values, method: "POST" });
    globalThis.location.href = "/apply/confirmation";
  });
}
