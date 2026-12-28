/* Pre-paint: last saved mode (localStorage mirror) or system, so a
   dark-mode user never sees a white flash. External file so the CSP
   needs no 'unsafe-inline' for scripts. */
try {
  var m = localStorage.getItem("colorMode");
  var dark = m === "dark" ||
    (m !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content =
    dark ? "#16141a" : "#ffffff";
} catch (e) {}
