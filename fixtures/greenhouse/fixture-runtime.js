/**
 * The interactive half of the Greenhouse fixtures: a React-Select style combobox and conditional fields.
 *
 * The markup is static; this script only adds the behaviour a real Greenhouse board renders, so the filler and
 * verifier exercise the same widgets they meet on the live site. It never submits anything; the fixture server
 * records a submit only if a test clicks the button itself.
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

const setupCombobox = (field) => {
  const listboxId = field.getAttribute("aria-controls");
  const listbox = listboxId === null ? null : document.getElementById(listboxId);

  if (listbox === null) {
    return;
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
};

const setupConditional = (wrapper) => {
  const [name, wanted] = (wrapper.dataset.showWhen || "").split(":");

  if (!name || !wanted) {
    return;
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
};

for (const field of document.querySelectorAll("input[role='combobox']")) {
  setupCombobox(field);
}

for (const wrapper of document.querySelectorAll("[data-show-when]")) {
  setupConditional(wrapper);
}
