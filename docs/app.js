(function () {
  var copyButton = document.getElementById("copy-install-btn");
  var statusRegion = document.getElementById("copy-status");

  if (!copyButton || !statusRegion) {
    return;
  }

  var resetTimerId = null;

  function setStatus(message, buttonLabel) {
    statusRegion.textContent = message;
    if (buttonLabel) {
      copyButton.textContent = buttonLabel;
    }
    if (resetTimerId !== null) {
      window.clearTimeout(resetTimerId);
    }
    resetTimerId = window.setTimeout(function () {
      copyButton.textContent = "Copy";
      statusRegion.textContent = "";
      resetTimerId = null;
    }, 2500);
  }

  copyButton.addEventListener("click", function () {
    var targetId = copyButton.getAttribute("data-copy-target");
    var targetEl = targetId ? document.getElementById(targetId) : null;
    var commandText = targetEl ? targetEl.textContent.trim() : "";

    if (!commandText) {
      return;
    }

    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      setStatus("Copy manually: " + commandText, "Copy");
      return;
    }

    navigator.clipboard.writeText(commandText).then(
      function () {
        setStatus("Copied '" + commandText + "' to clipboard.", "Copied");
      },
      function () {
        setStatus("Clipboard unavailable. Copy manually: " + commandText, "Copy");
      }
    );
  });
})();
