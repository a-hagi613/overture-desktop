/**
 * The interactive half of the Ashby fixtures: the yes/no button pair.
 *
 * The markup is static; this script only adds the behavior Ashby renders (a pressed button drives a hidden
 * checkbox), so the filler and verifier meet the same widget they meet on the live site. It never submits.
 */

for (const group of document.querySelectorAll(".ashby-application-form-input-yesno")) {
  const box = group.querySelector("input[type='checkbox']");
  const buttons = [...group.querySelectorAll("button")];

  for (const button of buttons) {
    button.addEventListener("click", () => {
      for (const other of buttons) {
        other.setAttribute("aria-pressed", other === button ? "true" : "false");
      }

      if (box instanceof HTMLInputElement) {
        box.checked = true;
        box.value = button.textContent.trim();
        box.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }
}
