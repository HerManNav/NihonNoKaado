(() => {
  const icon = document.querySelector('link[rel="icon"][data-light-href]');
  const defaultHref = icon.getAttribute("href");
  const lightTheme = window.matchMedia("(prefers-color-scheme: light)");

  function updateFavicon({ matches }) {
    icon.setAttribute("href", matches ? icon.dataset.lightHref : defaultHref);
  }

  updateFavicon(lightTheme);
  lightTheme.addEventListener?.("change", updateFavicon);
})();
