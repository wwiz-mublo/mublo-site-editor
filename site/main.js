const root = document.documentElement;
document.getElementById("theme").addEventListener("click", () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("site.theme", root.dataset.theme); } catch { /* 저장하지 못해도 이번에는 바뀐다 */ }
});

const figure = document.querySelector("figure");
const views = document.querySelectorAll("button[data-view]");
for (const button of views) {
  button.addEventListener("click", () => {
    figure.dataset.view = button.dataset.view;
    for (const b of views) b.setAttribute("aria-pressed", String(b === button));
  });
}
