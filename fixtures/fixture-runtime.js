/**
 * The shared runtime the bundle C and D fixture pages load.
 *
 * It only exists so a fixture form behaves like a real board: the submit is recorded by the local fixture server
 * (never by any real ATS), and the page then shows the board's own confirmation copy, or keeps the form when a
 * test needs the "no confirmation" case. Nothing here touches the network beyond the fixture server the page was
 * served from.
 */
for (const form of document.querySelectorAll("form[data-fixture-form]")) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const response = await fetch(form.dataset.submitUrl, {
      body: new FormData(form),
      method: "POST",
    });

    const error = document.querySelector("[data-fixture-error]");

    if (!response.ok) {
      if (error !== null) {
        error.textContent = "The application was refused.";
      }

      return;
    }

    if (form.dataset.confirmation === "none") {
      return;
    }

    document.body.innerHTML = `<main><h1>${form.dataset.confirmationTitle ?? "Thank you for applying"}</h1><p>${form.dataset.confirmationText ?? "Your application has been received."}</p></main>`;
  });
}
