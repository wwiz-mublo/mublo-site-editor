import {expect, test, vi} from "vitest";
import type {Connection} from "./api";
import {buildPrompt, focusOf, parseAnswer} from "./prompt";
import type {Row, Snapshot} from "./snapshot";

const row = (row_id: number, html = "<p>글</p>"): Row => ({
  row_id, admin_title: `블록${row_id}`, is_active: true, has_include: false, columns: [{index: 0, content_type: "html", editable: true, html, css: ""}],
});
const menu = (label: string, url: string, menu_code: string) => ({placement_id: 1, menu_code, parent_code: null, depth: 1, label, url, is_active: true, system: false, locked: false});
const snapshot = (html?: string): Snapshot => ({
  site_revision: 1, site: {}, boards: null,
  blocks: {
    positions: ["index", "left"],
    slots: [
      {slot: {position: "index"}, rows: [row(1, html)]},
      {slot: {position: "left", menu: "news"}, rows: [row(2)]},
      {slot: {position: "contenthead", menu: "__index__"}, rows: [row(3)]},
    ],
    pages: [{slot: {page_id: 9}, title: "소개", url: "/p/about", rows: [row(4)]}, {slot: {page_id: 10}, title: "약관", url: "/p/terms", rows: [row(5)]}],
  },
  menus: [menu("홈", "/", "home"), menu("커뮤니티", "/board", "all"), menu("새소식", "/board/news", "news")],
  content_types: [{content_type: "html", editable: true}, {content_type: "faq", editable: false}],
});
const connection: Connection = {
  scopes: [], max_operations: 20, preview_minutes: 30, mublo_version: null,
  tools: [{tool: "block.update", target: "{row}", input: "{columns}", summary: "고친다", options: []}, {tool: "theme.apply", target: "{}", input: "{frame?}", summary: "스킨", options: {frame: ["basic"]}}],
};
const dataOf = (user: string) => JSON.parse(user.split("## 사이트 스냅샷(JSON)\n")[1]!);
const rowsIn = (path: string) => dataOf(buildPrompt(snapshot(), connection, "요청", path).user).block_slots.flatMap((s: {rows: Row[]}) => s.rows.map((r) => r.row_id));

test("보고 있는 화면과 모든 화면에 걸친 블록만 보낸다", () => {
  expect(rowsIn("/")).toEqual([1, 3]);
  expect(rowsIn("/board/news/12")).toEqual([1, 2]);
  expect(rowsIn("/p/about")).toEqual([1, 4]);
  expect(focusOf(snapshot(), "/board/newsletter").menu).toBe("all");
  expect(focusOf(snapshot(), "/login")).toEqual({label: "/login"});
});

test("사이트가 알려 준 도구와 선택지만 준다", () => {
  const {system, schema, user} = buildPrompt(snapshot(), connection, "요청", "/");
  expect(system).toContain("- block.update target {row} input {columns} — 고친다");
  expect(system).not.toContain("- menu.add target");
  expect(JSON.stringify(schema)).toContain('"enum":["block.update","theme.apply"]');
  expect(dataOf(user)).toMatchObject({tool_options: {"theme.apply": {frame: ["basic"]}}, content_types: [{content_type: "html"}]});
});

const op = (over: object) => ({op_id: "op_01", tool: "block.update", note: "고침", target_json: '{"row":1}', input_json: "", ...over});
const reply = (...operations: object[]) => JSON.stringify({reply: " 네 ", summary: "제목", operations});

test("긴 화면은 내용을 줄여 보내고, 줄인 칸을 고치려는 답은 받지 않는다", () => {
  const {user, truncated} = buildPrompt(snapshot("가".repeat(90_000)), connection, "요청", "/");
  expect(user.length).toBeLessThan(85_000);
  expect(truncated).toEqual(["1:0"]);
  const rewrite = reply(op({input_json: '{"columns":[{"index":0,"content_type":"html","html_draft":{"html":"<p>새 글</p>"}}]}'}));
  expect(() => parseAnswer(rewrite, truncated)).toThrow(expect.objectContaining({code: "AI_ANSWER_INVALID"}));
  expect(parseAnswer(rewrite, []).operations).toHaveLength(1);
  expect(parseAnswer(reply(op({input_json: '{"row":{"admin_title":"새 이름"}}'})), truncated).operations).toHaveLength(1);
});

test("화면이 길어도 고른 블록은 전체를 보내 고칠 수 있게 한다", () => {
  const long = snapshot();
  // 하나하나는 길지 않지만 모두 더하면 상한을 넘는다.
  long.blocks.slots[0]!.rows = [11, 12, 13, 14, 15].map((id) => row(id, "가".repeat(18_000)));
  long.blocks.slots[2]!.rows = [row(3, "나".repeat(10_000))];
  const all = buildPrompt(long, connection, "요청", "/");
  expect(all.truncated).toEqual(["11:0", "12:0", "13:0", "14:0", "15:0", "3:0"]);
  const {user, truncated} = buildPrompt(long, connection, "요청", "/", {selected: row(3)});
  expect(truncated).toEqual(["11:0", "12:0", "13:0", "14:0", "15:0"]);
  expect(user).toContain("나".repeat(10_000));
  expect(buildPrompt(snapshot("가".repeat(90_000)), connection, "요청", "/", {selected: row(1)}).truncated).toEqual(["1:0"]);
});

test("AI 의 답을 변경안으로 바꾸고, 읽을 수 없으면 거절한다", () => {
  expect(parseAnswer(reply(op({})), [])).toEqual({
    reply: "네", summary: "제목", notes: ["고침"], operations: [{op_id: "op_01", tool: "block.update", target: {row: 1}, input: {}}],
  });
  for (const bad of ["글", "null", reply(op({input_json: "[1]"})), reply(op({target_json: "{"}))]) {
    expect(() => parseAnswer(bad, [])).toThrow(expect.objectContaining({code: "AI_ANSWER_INVALID"}));
  }
});

test("고른 블록과 거절 이유를 함께 알려 준다", () => {
  const {user} = buildPrompt(snapshot(), connection, "크게 해 줘", "/", {selected: row(1), rejection: {message: "안 되는 값", operations: []}});
  expect(user).toContain("운영자가 고른 블록: row_id 1 (블록1)");
  expect(user).toContain("이유: 안 되는 값");
});

test("지난 대화와 적용 전 변경안을 함께 보낸다", () => {
  const turns = Array.from({length: 12}, (_, i) => ({request: `요청${i}`, target: i === 11 ? "row_id 1 블록1" : undefined, reply: "답".repeat(900), outcome: "사이트에 적용함"}));
  const draft = [{op_id: "op_01", tool: "block.update", target: {row: 1}, input: {columns: [{index: 0, content_type: "html", html_draft: {html: "<p>초안</p>"}}]}}];
  const {user} = buildPrompt(snapshot(), connection, "더 크게", "/", {conversation: {turns, draft}});
  expect(user).not.toContain("요청1\n");
  expect(user).toContain("- 운영자: 요청2\n");
  expect(user).toContain("- 운영자(고른 블록: row_id 1 블록1): 요청11\n");
  expect(user).not.toContain("답".repeat(501));
  expect(user).toContain(`## 적용 전 변경안(operations JSON)\n${JSON.stringify(draft)}`);
  expect(buildPrompt(snapshot(), connection, "요청", "/").user).not.toContain("지난 대화");

  // 앞에서 이미 새로 쓴 칸은 전체 내용을 알고 있으니 이어 고칠 수 있다
  const long = snapshot("가".repeat(90_000));
  expect(buildPrompt(long, connection, "더 크게", "/", {conversation: {turns: [], draft}}).truncated).toEqual([]);
});

const frame = (html: string) => ({source: "skin", skin: "basic", html, css: "", has_js: false, has_unpublished_draft: false});
const rich = (header = "<header></header>"): Snapshot => ({
  ...snapshot(),
  frames: {header: frame(header), footer: frame("<footer></footer>"), tokens: [{name: "site_name", kind: "variable", label: "사이트명"}]},
  extensions: {faq: {url: "/faq", categories: [{category_id: 3, items: Array.from({length: 70}, (_, i) => ({faq_id: i}))}]}, banner: {banners: []}},
});
const withTools = (...tools: string[]): Connection => ({...connection, tools: tools.map((tool) => ({tool, target: "", input: "", summary: "", options: []}))});

test("도구가 있을 때만 그 규칙을 준다", () => {
  const old = buildPrompt(snapshot(), connection, "요청", "/");
  expect(old.system).toContain("헤더·푸터의 디자인이나 HTML(로고 효과, 메뉴 배치 등)은 여기서 고칠 수 없다");
  expect(old.system).not.toContain("standard_draft");
  expect(dataOf(old.user)).not.toHaveProperty("frames");
  const now = buildPrompt(rich(), withTools("frame.update", "page.add", "policy.update", "site.images"), "요청", "/").system;
  expect(now).not.toContain("여기서 고칠 수 없다");
  for (const rule of ["mubloPanelToggle", '{"page_id":{"$ref":"op_01.result.page_id"}}', "standard_draft: true", "asset_id"]) expect(now).toContain(rule);
});

test("푸터 메뉴는 도구가 있는 사이트에서만 고치고, 없으면 관리자 화면을 안내한다", () => {
  const old = buildPrompt(snapshot(), connection, "푸터 메뉴에서 홈 빼줘", "/");
  expect(old.system).toContain("메뉴 관리 화면에 있는 푸터 메뉴·유틸리티 메뉴 탭");
  expect(dataOf(old.user)).not.toHaveProperty("menu_lists");

  const item = (item_id: number, over = {}) => ({item_id, menu_code: "m", label: `메뉴${item_id}`, url: "/", visibility: "all", is_active: true, pair_code: null, ...over});
  const lists = {footer: [2, 1], utility: [3], items: [item(2), item(1), item(3, {visibility: "guest", pair_code: "auth"})], truncated: false};
  const now = buildPrompt({...snapshot(), menu_lists: lists}, withTools("menu_list.update"), "푸터 메뉴에서 홈 빼줘", "/");
  expect(now.system).toContain('menu_list.update target {"list":"footer"}');
  expect(now.system).not.toContain("볼 수도 고칠 수도 없다");
  expect(dataOf(now.user).menu_lists).toEqual({
    footer: [2, 1], utility: [3], truncated: false,
    items: [{item_id: 2, label: "메뉴2", url: "/"}, {item_id: 1, label: "메뉴1", url: "/"}, {item_id: 3, label: "메뉴3", url: "/", visibility: "guest", pair_code: "auth"}],
  });
});

test("헤더·푸터와 확장 자료를 보내고, 긴 목록은 잘랐다고 알린다", () => {
  const data = dataOf(buildPrompt(rich(), connection, "요청", "/").user);
  expect(data.frames.header).toMatchObject({html: "<header></header>", source: "skin"});
  expect(data.extensions.banner).toEqual({banners: []});
  expect(data.extensions.faq.truncated).toBe(true);
  expect(data.extensions.faq.data.categories[0].items).toHaveLength(60);
});

test("너무 큰 헤더는 보내지 않고, 고치려는 답도 받지 않는다", () => {
  const {user, truncated} = buildPrompt(rich("가".repeat(20_001)), connection, "요청", "/");
  expect(dataOf(user).frames.header).not.toHaveProperty("html");
  expect(truncated).toEqual(["frame:header"]);
  const change = (part: string) => reply(op({tool: "frame.update", target_json: JSON.stringify({part}), input_json: '{"html_draft":{}}'}));
  expect(() => parseAnswer(change("header"), truncated)).toThrow(expect.objectContaining({code: "AI_ANSWER_INVALID"}));
  expect(parseAnswer(change("footer"), truncated).operations).toHaveLength(1);
});

test("HTML 이 아닌 칸은 스킨과 항목을 함께 보낸다", () => {
  const from = snapshot();
  from.blocks.slots[0]!.rows[0]!.columns = [{index: 0, content_type: "board", editable: true, skin: "basic", items: [{id: "notice"}], display: {pc_count: 5}}];
  expect(dataOf(buildPrompt(from, connection, "요청", "/").user).block_slots[0].rows[0].columns[0]).toEqual({index: 0, content_type: "board", skin: "basic", items: [{id: "notice"}], display: {pc_count: 5}});
});

test("연도 없는 날짜를 정할 수 있게 오늘 날짜를 보낸다", () => {
  vi.useFakeTimers({now: new Date(2026, 11, 29, 0, 30)});
  try {
    expect(buildPrompt(snapshot(), connection, "요청", "/").user).toContain("오늘: 2026-12-29 (화)");
  } finally {
    vi.useRealTimers();
  }
});

test("그림을 올릴 수 있는 사이트에서만 붙인 그림의 이름을 알려 준다", () => {
  const attached = {past: 0, now: 1};
  const old = buildPrompt(snapshot(), connection, "요청", "/", {attached});
  expect(old.user).not.toContain("image_1");
  expect(old.system).toContain("이 사이트에서 아직 안 된다");
  const now = buildPrompt(snapshot(), withTools("site.images"), "요청", "/", {attached});
  expect(now.user).toContain("이름: image_1");
  expect(now.system).not.toContain("이 사이트에서 아직 안 된다");
});
