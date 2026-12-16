if (
  location.protocol === "https:"
  && ["grimoire-assistant.fr", "www.grimoire-assistant.fr"].includes(location.hostname)
  && "serviceWorker" in navigator
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js")
      .catch(error => console.error("Installation hors ligne du Grimoire impossible.", error));
  }, { once: true });
}
