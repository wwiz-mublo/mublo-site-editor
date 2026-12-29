// 사이트의 라이트·다크 모습을 잠시 바꾼다. 방문자가 고른 값(저장소)은 건드리지 않는다. dark 가 없으면 지금 상태만 알려 준다.
async (dark) => {
  const root = document.documentElement;
  if (dark !== null) {
    root.classList.toggle("dark", dark);
    // 사이트의 전환 버튼과 같게, 라이트일 때는 표시를 지운다.
    if (dark) root.setAttribute("data-theme", "dark"); else root.removeAttribute("data-theme");
    // 색이 바뀌는 효과가 끝나기를 기다린다.
    await new Promise((done) => setTimeout(done, 600));
  }
  return {dark: root.getAttribute("data-theme") === "dark" || root.classList.contains("dark")};
}
