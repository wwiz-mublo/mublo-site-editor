// 사이트 페이지에 넣는 스크립트. 블록 테두리를 그리고, 고르기가 켜져 있을 때 누른 블록을 앱에 알린다.
(() => {
  if (window.top !== window) return;
  let picking = false;
  let selected = null;
  let hovered = null;

  const rowOf = (el) => {
    const section = el instanceof Element ? el.closest('[class*="block-section--"]') : null;
    const id = section && /(?:^|\s)block-section--(\d+)(?:\s|$)/.exec(section.className)?.[1];
    return id ? {section, id: Number(id)} : null;
  };

  const frame = (line) => {
    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed", zIndex: "2147483647", pointerEvents: "none", display: "none",
      border: `2px ${line} #171717`, boxShadow: "0 0 0 2px #fff, inset 0 0 0 2px #fff", boxSizing: "border-box",
    });
    return box;
  };
  const hoverBox = frame("dashed");
  const selectedBox = frame("solid");

  const fit = (box, section) => {
    const rect = section?.isConnected ? section.getBoundingClientRect() : null;
    box.style.display = rect ? "block" : "none";
    if (!rect) return;
    box.style.left = `${rect.left}px`;
    box.style.top = `${rect.top}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
  };
  const draw = () => {
    if (!hoverBox.isConnected) document.documentElement.append(hoverBox, selectedBox);
    const section = selected === null ? null : document.querySelector(`.block-section--${selected}`);
    fit(selectedBox, section);
    fit(hoverBox, picking && hovered !== section ? hovered : null);
  };

  addEventListener("mousemove", (e) => {
    const next = rowOf(e.target)?.section ?? null;
    if (next !== hovered) { hovered = next; draw(); }
  }, true);
  document.addEventListener("mouseleave", () => { hovered = null; draw(); });
  addEventListener("scroll", draw, {capture: true, passive: true});
  addEventListener("resize", draw);
  addEventListener("click", (e) => {
    const row = picking ? rowOf(e.target) : null;
    if (!row) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    location.href = `mublo-editor://block/${row.id}`;
  }, true);

  Object.defineProperty(window, "__mubloSiteEditor", {value: (pick, row) => {
    const moved = row !== null && row !== selected;
    picking = pick;
    selected = row;
    draw();
    const section = moved ? document.querySelector(`.block-section--${row}`) : null;
    const rect = section?.getBoundingClientRect();
    if (rect && (rect.bottom < 0 || rect.top > innerHeight)) section.scrollIntoView({block: "center"});
  }});
})();
