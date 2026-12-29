// 사이트 화면을 찍기 전에 부르는 함수. 아직 찍지 않은 바뀐 블록이 있으면 그 자리로 옮기고, 화면이 자리 잡기를 기다린다.
// touched: 변경안이 고친 행, known: 변경 전에 있던 행(여기 없으면 새 블록이다), frames: 바꾼 헤더·푸터, seen: 이미 찍은 것
async ({touched, known, frames, seen}) => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const blocks = [...document.querySelectorAll('[class*="block-section--"]')]
    .map((section) => ({section, id: Number(/(?:^|\s)block-section--(\d+)(?:\s|$)/.exec(section.className)?.[1])}))
    .filter(({section, id}) => id && (touched.includes(id) || !known.includes(id)) && section.getClientRects().length > 0);
  const parts = frames.map((id) => ({section: document.querySelector(`.mublo-frame-${CSS.escape(id)}`), id})).filter(({section}) => section?.getClientRects().length > 0);
  const changed = [...parts.filter(({id}) => id === "header"), ...blocks, ...parts.filter(({id}) => id !== "header")];
  const next = changed.find(({id}) => !seen.includes(id));
  if (next) {
    const tall = next.section.getBoundingClientRect().height > innerHeight;
    next.section.scrollIntoView({block: tall ? "start" : "center", behavior: "instant"});
  }
  const images = [...document.images].filter((image) => {
    const rect = image.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < innerHeight && !image.complete;
  });
  await Promise.race([Promise.all([document.fonts.ready, ...images.map((image) => new Promise((done) => { image.onload = image.onerror = done; }))]), wait(4000)]);
  // 나타나는 효과가 끝나기를 기다린다.
  if (next) await wait(800);
  const visible = changed.filter(({section}) => {
    const rect = section.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  }).map(({id}) => id);
  const done = [...new Set([...seen, ...visible, ...(next ? [next.id] : [])])];
  return {width: innerWidth, seen: done, more: changed.some(({id}) => !done.includes(id))};
}
