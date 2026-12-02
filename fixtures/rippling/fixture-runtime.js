/**
 * The interactive half of the Rippling fixtures: an ARIA combobox with the listbox its script renders, and a field
 * revealed by an answer.
 *
 * The markup is static; this script only adds the behaviour the real board renders. It never submits anything.
 */

const closeCombobox = (field, listbox) => {
  listbox.hidden = true;
  field.setAttribute("aria-expanded", "false");
};

const openCombobox = (field, listbox) => {
  listbox.hidden = false;
  field.setAttribute("aria-expanded", "true");
};

const choose = (field, listbox, option) => {
  const label = option.textContent.replace(/\s+/gu, " ").trim();
  const container = field.closest(".select__container");

  field.value = label;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));

  if (container !== null) {
    let shown = container.querySelector(".select__single-value");

    if (shown === null) {
      shown = document.createElement("div");
      shown.className = "select__single-value";
      container.append(shown);
    }

    shown.textContent = label;
  }

  closeCombobox(field, listbox);
};

const showOptions = (field, listbox, query) => {
  const wanted = query.trim().toLowerCase();
  const options = (field.dataset.options || "")
    .split(",")
    .map((option) => option.trim())
    .filter((option) => option !== "")
    .filter((option) => wanted === "" || option.toLowerCase().includes(wanted));

  listbox.replaceChildren();

  for (const option of options) {
    const item = document.createElement("li");

    item.setAttribute("role", "option");
    item.dataset.value = option;
    item.textContent = option;
    item.addEventListener("mousedown", (event) => {
      event.preventDefault();
      choose(field, listbox, item);
    });
    item.addEventListener("click", (event) => {
      event.preventDefault();
      choose(field, listbox, item);
    });
    listbox.append(item);
  }
};

for (const field of document.querySelectorAll("input[role='combobox']")) {
  const listboxId = field.getAttribute("aria-controls");
  const listbox = listboxId === null ? null : document.getElementById(listboxId);

  if (listbox === null) {
    continue;
  }

  field.addEventListener("focus", () => {
    showOptions(field, listbox, "");
    openCombobox(field, listbox);
  });
  field.addEventListener("click", () => {
    showOptions(field, listbox, "");
    openCombobox(field, listbox);
  });
  field.addEventListener("input", () => {
    showOptions(field, listbox, field.value);
    openCombobox(field, listbox);
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeCombobox(field, listbox);
    }
  });
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Node) || !listbox.contains(event.target)) {
      closeCombobox(field, listbox);
    }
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
