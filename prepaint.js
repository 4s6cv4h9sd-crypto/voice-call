try {
  var m = localStorage.getItem("colorMode");
  var dark = m === "dark" ||
    (m !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content =
    dark ? "#16141a" : "#ffffff";
} catch (e) {}