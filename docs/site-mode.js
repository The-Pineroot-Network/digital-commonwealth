/* The Pineroot Network reading-mode switcher (Overview vs Technical).
   Runs in <head> before paint to prevent mode flicker, while pure CSS
   radio-input rules provide a full fallback when JavaScript is disabled. */
(function () {
  var STORAGE_KEY = "pineroot-reading-mode";
  var root = document.documentElement;

  function readSavedMode() {
    try {
      var params = new URLSearchParams(window.location.search || "");
      var fromQuery = params.get("mode");
      if (fromQuery === "technical" || fromQuery === "overview") {
        try {
          window.localStorage.setItem(STORAGE_KEY, fromQuery);
        } catch (err) {}
        return fromQuery;
      }
    } catch (err) {}

    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "technical" || saved === "overview") {
        return saved;
      }
    } catch (err) {}

    return "overview";
  }

  function applyMode(mode, persist) {
    var normalized = mode === "technical" ? "technical" : "overview";
    root.setAttribute("data-mode", normalized);
    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, normalized);
      } catch (err) {}
    }
    var overRadio = document.getElementById("mode-overview");
    var techRadio = document.getElementById("mode-technical");
    if (overRadio) overRadio.checked = normalized === "overview";
    if (techRadio) techRadio.checked = normalized === "technical";
  }

  applyMode(readSavedMode(), false);

  document.addEventListener("DOMContentLoaded", function () {
    if (!document.querySelector(".reading-mode-bar")) {
      return;
    }

    var current = root.getAttribute("data-mode") || "overview";

    if (window.location.hash && window.location.hash.length > 1 && current === "overview") {
      var targetId = decodeURIComponent(window.location.hash.slice(1));
      var targetEl = document.getElementById(targetId);
      if (targetEl && targetEl.closest && targetEl.closest(".layer-technical")) {
        current = "technical";
        applyMode("technical", false);
        targetEl.scrollIntoView();
      }
    }

    applyMode(current, false);

    var radios = document.querySelectorAll('input[name="pineroot-mode"]');
    for (var i = 0; i < radios.length; i++) {
      radios[i].addEventListener("change", function (ev) {
        if (ev.target && ev.target.checked) {
          applyMode(ev.target.value, true);
        }
      });
    }

    var triggers = document.querySelectorAll("[data-set-mode]");
    for (var j = 0; j < triggers.length; j++) {
      triggers[j].addEventListener("click", function (ev) {
        var desired = ev.currentTarget.getAttribute("data-set-mode");
        var shouldScroll = ev.currentTarget.getAttribute("data-scroll-top") === "1";
        if (desired === "technical" || desired === "overview") {
          ev.preventDefault();
          applyMode(desired, true);
          if (shouldScroll) {
            var main = document.getElementById("content");
            if (main) {
              var reduced =
                window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              main.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
            }
          }
        }
      });
    }
  });
})();
