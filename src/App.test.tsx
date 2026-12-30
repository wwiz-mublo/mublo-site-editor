import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {version} from "../package.json";
import {App} from "./App";

vi.mock("@tauri-apps/api/core", () => ({invoke: vi.fn()}));
vi.mock("@tauri-apps/api/event", () => ({listen: vi.fn()}));
vi.mock("./image", () => ({MAX_IMAGES: 4, toUpload: async ({file}: {file: File}) => ({name: file.name, bytes: new Uint8Array([1])}), readImage: async (file: File) => {
  if (!file.type.startsWith("image/")) throw new Error();
  return {view: `data:image/jpeg;base64,${file.name}`, file};
}}));
class Observer { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", class extends Observer { constructor(private changed: (entries: unknown[]) => void) { super(); } observe() { this.changed([]); } });
vi.stubGlobal("IntersectionObserver", Observer);
Element.prototype.scrollTo ??= () => {};
vi.stubGlobal("matchMedia", () => ({matches: true, addEventListener: () => {}}));

const site = {id: "1", origin: "https://a.example"};
const tools = ["block.move", "block.toggle", "block.remove", "block.duplicate"].map((tool) => ({tool, target: "{row}", input: "{}", summary: "", options: []}));
const scopes = ["site_editor.read", "site_editor.plan", "site_editor.apply"];
const row = (row_id: number, admin_title: string, is_active = true) => ({row_id, admin_title, is_active, has_include: false, columns: []});
const snapshot = (rows: unknown[]) => ({site_revision: 7, site: {}, blocks: {positions: [], slots: [{slot: {position: "index"}, rows}], pages: []}, menus: [], boards: null, content_types: []});

let handlers: Record<string, (args: any) => unknown>;
let emit: (payload: unknown) => void;
const calls = (command: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === command).map(([, args]) => args as any);

beforeEach(() => {
  handlers = {
    list_sites: () => [site],
    check_site: () => ({scopes, tools, max_operations: 20, preview_minutes: 30}),
    read_snapshot: () => snapshot([row(1, "인사말"), row(2, "안내 카드"), row(3, "지난 행사", false)]),
    open_site_view: ({path}) => void Promise.resolve().then(() => emit?.({type: "loaded", path})),
    capture_site_view: () => ({images: ["data:image/jpeg;base64,x"], dark: [false], width: 1280}),
    ai_account: () => ({signed_in: true, email: "me@a.example", registered: true}),
    validate_plan: () => ({change_set_id: "c1"}),
    preview_change_set: () => ({preview_url: "/?_mublo_site_preview=t", warnings: []}),
    apply_change_set: () => ({}),
    restore_change_set: () => ({}),
  };
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args) => handlers[command]?.(args) as never);
  vi.mocked(listen).mockImplementation(async (name, handler) => {
    if (name !== "site-view") return () => {};
    emit = (payload) => act(() => handler({payload} as never));
    return () => {};
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

const button = (name: string) => screen.findByRole("button", {name});
const press = async (name: string) => fireEvent.click(await button(name));
/** 설정을 열어 메뉴를 고른다. */
const openSettings = async (menu: string) => {
  fireEvent.click(await screen.findByRole("button", {name: /^설정/}));
  fireEvent.click(await screen.findByRole("tab", {name: new RegExp(`^${menu}`)}));
};
/** 설정의 사이트 목록에서 한 줄 */
const siteRow = (host: string) => screen.findByRole("button", {name: new RegExp(`^${host}`)});
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});

/** 메인 화면이 열린 뒤 블록을 누르고 작업까지 시킨다. */
async function requestBlock(rowId: number, action: string) {
  await waitFor(() => expect(calls("open_site_view")).toHaveLength(1));
  emit({type: "loaded", path: "/"});
  emit({type: "block_picked", row_id: rowId});
  await press(action);
}

test("사이트가 없으면 연결 화면에서 시작하고, 연결하면 그 사이트를 연다", async () => {
  let sites: unknown[] = [];
  handlers.list_sites = () => sites;
  const connect = vi.fn(() => { sites = [site]; return {site}; });
  handlers.connect_site = connect;
  render(<App />);

  await screen.findByRole("heading", {name: "사이트 연결"});
  fill("사이트 주소", "a.example");
  fill("클라이언트 ID", "app_x");
  fill("비밀값", "s3cret");
  await press("연결하기");

  await screen.findByText("어디를 바꿀까요?");
  expect(connect).toHaveBeenCalledWith({url: "a.example", clientId: "app_x", secret: "s3cret"});
  expect(calls("open_site_view")[0]).toEqual({id: "1", path: "/", previewUrl: undefined});
});

test("사이트가 없어도 앱을 둘러보고 ChatGPT에 먼저 로그인할 수 있다", async () => {
  handlers.list_sites = () => [];
  let signed = false;
  handlers.check_update = () => ({version: "1.2.3", notes: ""});
  handlers.ai_account = () => ({signed_in: signed, email: "me@a.example", registered: false});
  handlers.ai_login = () => { signed = true; return {signed_in: true, email: "me@a.example", registered: true}; };
  render(<App />);
  await screen.findByRole("heading", {name: "사이트 연결"});
  for (const name of ["메인 화면", "블록 고르기", "새로고침"]) expect((await button(name) as HTMLButtonElement).disabled, name).toBe(true);

  await press("AI 설정 열기");
  await press("ChatGPT로 로그인");
  await screen.findByText("me@a.example");
  fireEvent.click(await screen.findByRole("tab", {name: /^사이트 연결/}));
  await screen.findByText("연결한 사이트 0개");
  await press("설정 닫기");
  await screen.findByText(/사이트를 연결하면 바로 요청할 수 있습니다/);
  await openSettings("업데이트");
  await screen.findByText(/1\.2\.3 버전으로 업데이트할 수 있습니다/);
  expect(calls("open_site_view")).toHaveLength(0);
});

test("연결에 실패하면 이유와 다음 할 일을 보여 주고 입력을 남긴다", async () => {
  handlers.list_sites = () => [];
  handlers.connect_site = () => { throw {code: "SITE_EDITOR_UNAVAILABLE", message: "연결을 켜지 않았습니다."}; };
  render(<App />);

  await screen.findByRole("heading", {name: "사이트 연결"});
  fill("사이트 주소", "a.example");
  fireEvent.submit((await button("연결하기")).closest("form")!);

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("연결을 켜지 않았습니다.");
  expect(alert.textContent).toContain("‘앱 연결’ 플러그인을 켜 주세요");
  expect((screen.getByLabelText("사이트 주소") as HTMLInputElement).value).toBe("a.example");
});

test("연결이 안 되면 사이트 화면을 열지 않는다", async () => {
  handlers.check_site = () => { throw {code: "CLIENT_REVOKED", message: "끊긴 앱입니다."}; };
  render(<App />);
  await screen.findByText("끊긴 앱입니다.");
  expect(calls("open_site_view")).toHaveLength(0);
  expect(calls("place_site_view").every(({placement}) => placement === null)).toBe(true);
});

test("지우기는 한 번 더 확인한다", async () => {
  let sites: unknown[] = [site];
  handlers.list_sites = () => sites;
  const remove = vi.fn(() => { sites = []; });
  handlers.remove_site = remove;
  render(<App />);

  await openSettings("사이트 연결");
  fireEvent.click(await siteRow("a.example"));
  await press("이 PC에서 지우기");
  expect(remove).not.toHaveBeenCalled();
  await screen.findByText(/적용하지 않은 미리보기와 대화도 사라집니다/);
  await press("지우기");

  await screen.findByLabelText("사이트 주소");
  expect(remove).toHaveBeenCalledWith({id: "1"});
});

test("설정에서 연결한 사이트를 모두 보고, 다른 사이트를 지워도 하던 미리보기가 남는다", async () => {
  const other = {id: "2", origin: "https://b.example"};
  let sites = [site, other];
  handlers.list_sites = () => sites;
  handlers.remove_site = ({id}) => { sites = sites.filter((s) => s.id !== id); };
  handlers.check_site = ({id}) => ({scopes: id === "2" ? scopes.slice(0, 1) : scopes, tools, max_operations: 20, preview_minutes: 30, mublo_version: id === "2" ? "1.14.0" : null});
  render(<App />);
  await requestBlock(2, "숨기기");
  await button("사이트에 적용");

  await openSettings("사이트 연결");
  expect((await siteRow("a.example")).textContent).toContain("보는 중");
  expect((await siteRow("b.example")).textContent).not.toContain("보는 중");
  fireEvent.click(await siteRow("b.example"));
  await screen.findByText("1/3");
  await screen.findByText("1.14.0");
  await press("이 PC에서 지우기");
  expect(screen.queryByText(/적용하지 않은 미리보기와 대화도/)).toBeNull();
  await press("지우기");

  await waitFor(() => expect(screen.queryByRole("button", {name: /b\.example/})).toBeNull());
  await siteRow("a.example");
  await press("설정 닫기");
  await button("사이트에 적용");
  expect(calls("preview_change_set")).toHaveLength(1);
});

test("사이트를 더하거나 접속 정보를 바꿔도 하던 미리보기가 남는다", async () => {
  const other = {id: "2", origin: "https://b.example"};
  let sites = [site];
  handlers.list_sites = () => sites;
  const connect = vi.fn(({url}) => {
    if (url === site.origin) return {site, connection: {scopes: scopes.slice(0, 2), tools, max_operations: 20, preview_minutes: 30}};
    sites = [site, other];
    return {site: other, connection: {scopes, tools, max_operations: 20, preview_minutes: 30}};
  });
  handlers.connect_site = connect;
  render(<App />);
  await requestBlock(2, "숨기기");
  await button("사이트에 적용");

  await openSettings("사이트 연결");
  await press("사이트 추가");
  await press("취소");
  await press("사이트 추가");
  fill("사이트 주소", "b.example");
  fill("클라이언트 ID", "app_b");
  fill("비밀값", "s");
  await press("연결하기");
  await screen.findByRole("heading", {name: "https://b.example"});
  await press("사이트 목록으로");
  await siteRow("b.example");

  fireEvent.click(await siteRow("a.example"));
  await press("접속 정보 바꾸기");
  expect(screen.queryByLabelText("사이트 주소")).toBeNull();
  fill("클라이언트 ID", "app_new");
  fill("비밀값", "new");
  await press("연결하기");
  await screen.findByText("허용된 작업");
  expect(connect).toHaveBeenLastCalledWith({url: "https://a.example", clientId: "app_new", secret: "new"});

  await press("설정 닫기");
  expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(true);
  expect(calls("preview_change_set")).toHaveLength(1);
});

test("사이트 순서를 끌거나 화살표 키로 바꾸면 바로 저장하고 드롭다운도 따라 바뀐다", async () => {
  let saved = ["a", "b", "c"].map((name) => ({id: name, origin: `https://${name}.example`}));
  let broken = false;
  handlers.list_sites = () => saved;
  handlers.reorder_sites = ({ids}) => {
    if (broken) throw {code: "STORE_FAILED", message: "저장하지 못했습니다."};
    saved = ids.map((id: string) => saved.find((s) => s.id === id)!);
  };
  render(<App />);
  await requestBlock(2, "숨기기");
  await button("사이트에 적용");
  await openSettings("사이트 연결");
  const handle = (host: string) => screen.findByRole("button", {name: new RegExp(`^순서 바꾸기: ${host}`)});
  const shown = () => within(screen.getByRole("list", {name: "연결한 사이트"})).getAllByRole("listitem").map((li) => li.textContent?.[0]).join("");

  // 줄 높이 40 으로 놓인 목록
  Element.prototype.setPointerCapture = () => {};
  const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, this.tagName === "LI" ? [...this.parentElement!.children].indexOf(this) * 40 : 0, 100, 40);
  });
  const grip = await handle("a.example");
  fireEvent.pointerDown(grip, {button: 0, clientY: 20});
  fireEvent.pointerMove(grip, {clientY: 65});
  expect(calls("reorder_sites")).toHaveLength(0);
  fireEvent.pointerMove(grip, {clientY: 500});
  fireEvent.pointerUp(grip);
  rect.mockRestore();
  expect(shown()).toBe("bca");
  expect(calls("reorder_sites")).toEqual([{ids: ["b", "c", "a"]}]);

  fireEvent.keyDown(await handle("a.example"), {key: "ArrowUp"});
  expect(shown()).toBe("bac");
  fireEvent.keyDown(await handle("b.example"), {key: "ArrowUp"});
  expect(calls("reorder_sites")).toHaveLength(2);

  broken = true;
  fireEvent.keyDown(await handle("c.example"), {key: "ArrowUp"});
  await screen.findByText("저장하지 못했습니다.");
  expect(shown()).toBe("bac");

  await press("설정 닫기");
  await button("사이트에 적용");
  expect(calls("preview_change_set")).toHaveLength(1);
  fireEvent.click(screen.getByRole("combobox", {name: "사이트"}));
  expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["b.example", "a.example", "c.example"]);
});

test("다시 켜면 마지막에 보던 사이트를 열고, 그 사이트가 없으면 첫 사이트를 연다", async () => {
  const other = {id: "2", origin: "https://b.example"};
  handlers.list_sites = () => [site, other];
  const {unmount} = render(<App />);
  await waitFor(() => expect(calls("open_site_view").at(-1)?.id).toBe("1"));
  fireEvent.click(screen.getByRole("combobox", {name: "사이트"}));
  const option = await screen.findByRole("option", {name: "b.example"});
  for (const step of [fireEvent.mouseMove, fireEvent.pointerDown, fireEvent.click]) step(option);
  await waitFor(() => expect(calls("open_site_view").at(-1).id).toBe("2"));
  unmount();

  vi.mocked(invoke).mockClear();
  const again = render(<App />);
  await waitFor(() => expect(calls("open_site_view").map(({id}) => id)).toEqual(["2"]));
  again.unmount();

  handlers.list_sites = () => [site];
  vi.mocked(invoke).mockClear();
  render(<App />);
  await waitFor(() => expect(calls("open_site_view").map(({id}) => id)).toEqual(["1"]));
});

test("사이트가 많으면 주소로 찾고, 연결이 안 되는 사이트는 까닭을 보여 준다", async () => {
  handlers.list_sites = () => [site, ...Array.from({length: 7}, (_, i) => ({id: String(i + 2), origin: `https://shop${i}.example`}))];
  handlers.check_site = ({id}) => {
    if (id !== "1") throw {code: "CLIENT_REVOKED", message: "끊긴 앱입니다."};
    return {scopes, tools, max_operations: 20, preview_minutes: 30};
  };
  render(<App />);
  await openSettings("사이트 연결");
  fireEvent.change(await screen.findByLabelText("사이트 찾기"), {target: {value: "SHOP3"}});
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(await siteRow("shop3.example"));
  await screen.findByText("끊긴 앱입니다.");
  await button("다시 확인");
  await button("접속 정보 바꾸기");
});

test("블록을 옮기면 미리보기부터 열고, 적용은 사용자가 누를 때만 한다", async () => {
  render(<App />);
  await requestBlock(2, "위로");

  await button("사이트에 적용");
  expect(calls("validate_plan")).toEqual([{id: "1", summary: "‘안내 카드’ 블록 위로 옮기기", revision: 7,
    operations: [{op_id: "op_01", tool: "block.move", target: {row: 2}, input: {place: {before: 1}}}]}]);
  expect(calls("open_site_view").at(-1)).toEqual({id: "1", path: "/", previewUrl: "/?_mublo_site_preview=t"});
  expect(calls("apply_change_set")).toHaveLength(0);

  await press("사이트에 적용");
  await screen.findByText("사이트에 적용했습니다.");
  expect(calls("open_site_view").at(-1).previewUrl).toBeUndefined();

  await press("되돌리기");
  await screen.findByText("적용하기 전으로 되돌렸습니다.");
  expect(calls("restore_change_set")).toEqual([{id: "1", changeSetId: "c1"}]);
});

test("미리보기 시간이 지나면 적용할 수 없고 운영 화면으로 돌아온다", async () => {
  vi.useFakeTimers({shouldAdvanceTime: true});
  render(<App />);
  await requestBlock(2, "숨기기");
  await button("사이트에 적용");

  await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
  expect(screen.queryByRole("button", {name: "사이트에 적용"})).toBeNull();
  expect(calls("open_site_view").at(-1).previewUrl).toBeUndefined();

  await press("다시 미리보기");
  await button("사이트에 적용");
  expect(calls("validate_plan")).toHaveLength(1);
  expect(calls("preview_change_set")).toHaveLength(2);
});

test("적용하는 사이 사이트가 바뀌었으면 다시 요청하게 한다", async () => {
  handlers.apply_change_set = () => { throw {code: "RESOURCE_REVISION_CONFLICT", message: "다른 변경이 있습니다."}; };
  render(<App />);
  await requestBlock(2, "숨기기");
  await press("사이트에 적용");

  expect((await screen.findByRole("alert")).textContent).toContain("지금 화면을 확인하고 다시 요청해 주세요");
  expect(screen.queryByRole("button", {name: "사이트에 적용"})).toBeNull();
  expect(calls("read_snapshot")).toHaveLength(3);
});

test("적용 응답을 못 받으면 사이트에 물어 결과를 확인한다", async () => {
  handlers.apply_change_set = () => { throw {code: "SITE_TIMEOUT", message: "응답이 없습니다."}; };
  let status = "previewed";
  handlers.read_change_set = () => ({status});
  render(<App />);
  await requestBlock(2, "숨기기");
  await press("사이트에 적용");
  await screen.findByText("응답이 없습니다.");

  status = "applied";
  await press("사이트에 적용");
  await screen.findByText("사이트에 적용했습니다.");
});

test("적용 권한이 없으면 미리보기까지만 한다", async () => {
  handlers.check_site = () => ({scopes: scopes.slice(0, 2), tools, max_operations: 20, preview_minutes: 30});
  render(<App />);
  await requestBlock(2, "숨기기");
  expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(true);
  await screen.findByText(/미리보기까지만 허용/);
});

test("왼쪽 목록에서 화면을 고르면 그 화면을 연다", async () => {
  handlers.read_snapshot = () => ({...snapshot([row(1, "인사말")]), menus: [{menu_code: "c", label: "커뮤니티", url: "/community", is_active: true}]});
  render(<App />);
  await screen.findByText("어디를 바꿀까요?");
  await press("커뮤니티");
  expect(calls("open_site_view").at(-1)).toEqual({id: "1", path: "/community", previewUrl: undefined});
  expect((await button("커뮤니티")).getAttribute("aria-current")).toBe("page");
});

test("앱 화면 모드를 고르면 바로 바뀌고 기억한다", async () => {
  render(<App />);
  await openSettings("일반");
  await press("다크");
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  await press("라이트");
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(localStorage.getItem("app.theme")).toBe("light");
  await press("시스템");
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  localStorage.clear();
});

test("앱을 켠 뒤 사이트에서 다시 켠 블록도 누르면 고른다", async () => {
  render(<App />);
  await waitFor(() => expect(calls("open_site_view")).toHaveLength(1));
  emit({type: "loaded", path: "/"});
  emit({type: "block_picked", row_id: 2});
  await screen.findByText("안내 카드");
  expect(calls("read_snapshot")).toHaveLength(1);

  handlers.read_snapshot = () => snapshot([row(1, "인사말"), row(2, "안내 카드"), row(3, "지난 행사")]);
  emit({type: "block_picked", row_id: 3});
  await screen.findByText("지난 행사");
  expect(calls("read_snapshot")).toHaveLength(2);
  expect(calls("mark_site_view").at(-1)).toEqual({picking: true, rowId: 3});
});

test("숨긴 블록은 목록에서 다시 보이게 한다", async () => {
  render(<App />);
  await press("숨긴 블록 1개");
  fireEvent.click(within(await screen.findByRole("region", {name: "숨긴 블록"})).getByRole("button", {name: "다시 보이기"}));
  await button("사이트에 적용");
  expect(calls("validate_plan")[0].operations[0]).toMatchObject({tool: "block.toggle", target: {row: 3}, input: {active: true}});
});

test("기록에서 되돌리기는 한 번 더 확인한다", async () => {
  handlers.list_change_sets = () => ({change_sets: [
    {change_set_id: "c9", status: "applied", summary: "메뉴 이름 바꾸기", created_at: "2026-12-28 10:12:22", applied_at: "2026-12-28 10:13:00"},
    {change_set_id: "c8", status: "previewed", summary: "안 쓴 변경", created_at: "2026-12-28 10:10:00", applied_at: null},
  ]});
  render(<App />);
  await screen.findByText("어디를 바꿀까요?");
  fireEvent.change(await box(), {target: {value: "적던 글"}});
  fireEvent.click(screen.getByRole("tab", {name: "기록"}));
  await press("되돌리기");
  expect(screen.queryByText("안 쓴 변경")).toBeNull();
  expect(calls("restore_change_set")).toHaveLength(0);
  await press("적용 전으로 되돌리기");
  await waitFor(() => expect(calls("restore_change_set")).toEqual([{id: "1", changeSetId: "c9"}]));
  fireEvent.click(screen.getByRole("tab", {name: "대화"}));
  expect((await box()).value).toBe("적던 글");
});

test("고른 블록의 글을 AI 없이 고쳐 미리보기까지 연다", async () => {
  const card = {...row(2, "안내 카드"), columns: [{index: 0, content_type: "html", editable: true, html: "<h2>안내</h2><p>월요일 휴무</p>", css: ""}]};
  handlers.read_snapshot = () => ({...snapshot([row(1, "인사말"), card]), content_types: [{content_type: "html", editable: true, rules: {elements: ["h2", "p"]}}]});
  handlers.check_site = () => ({scopes, tools: [...tools, {tool: "block.update", target: "", input: "", summary: "", options: []}], max_operations: 20, preview_minutes: 30});
  render(<App />);
  await requestBlock(2, "글 고치기");
  expect((await button("미리보기") as HTMLButtonElement).disabled).toBe(true);
  fill("글", "화요일 휴무");
  await press("미리보기");
  await button("사이트에 적용");
  expect(calls("ai_ask")).toHaveLength(0);
  expect(JSON.stringify(calls("validate_plan")[0])).toContain("<h2>안내</h2><p>화요일 휴무</p>");

  await press("취소");
  handlers.read_snapshot = () => snapshot([row(1, "인사말"), row(2, "안내 카드")]);
  await press("글 고치기");
  fill("글", "수요일 휴무");
  await press("미리보기");
  await screen.findByText(/그 사이 사이트가 바뀌어/);
  expect(calls("validate_plan")).toHaveLength(1);
});

const answer = (operations: unknown[], reply = "안내 카드를 숨깁니다.") => JSON.stringify({reply, summary: "안내 카드 숨기기", operations});
const hide = {op_id: "op_01", tool: "block.toggle", note: "안내 카드 숨김", target_json: '{"row":2}', input_json: '{"active":false}'};
const box = () => screen.findByRole("textbox", {name: "요청"}) as Promise<HTMLTextAreaElement>;
async function ask(text: string) {
  fireEvent.change(await box(), {target: {value: text}});
  fireEvent.keyDown(await box(), {key: "Enter"});
}

test("채팅으로 요청하면 AI 가 만든 변경안을 미리보기까지 연다", async () => {
  handlers.ai_ask = () => answer([hide]);
  render(<App />);
  await ask("안내 카드 숨겨 줘");

  await button("사이트에 적용");
  screen.getByText("안내 카드를 숨깁니다.");
  screen.getByText("안내 카드 숨김");
  expect(calls("ai_ask")[0].user).toContain("안내 카드 숨겨 줘");
  expect(calls("validate_plan")).toEqual([{id: "1", summary: "안내 카드 숨기기", revision: 7,
    operations: [{op_id: "op_01", tool: "block.toggle", target: {row: 2}, input: {active: false}}]}]);
  expect(calls("apply_change_set")).toHaveLength(0);
  expect((await box()).value).toBe("");
});

test("적용하기 전에 이어서 요청하면 앞 변경안을 이어받은 새 미리보기로 바꾼다", async () => {
  let made = 0;
  handlers.ai_ask = () => answer([hide], `답${made + 1}`);
  handlers.validate_plan = () => ({change_set_id: `c${++made}`});
  handlers.preview_change_set = ({changeSetId}: any) => ({preview_url: `/?p=${changeSetId}`, warnings: []});
  render(<App />);
  await ask("안내 카드 숨겨 줘");
  await button("사이트에 적용");
  await ask("인사말도 숨겨 줘");

  await screen.findByText("답2");
  await waitFor(() => expect(calls("open_site_view").at(-1).previewUrl).toBe("/?p=c2"));
  screen.getByText("다음 요청에서 이어 고쳤습니다.");
  const {user} = calls("ai_ask")[1];
  expect(user).toContain("- 운영자: 안내 카드 숨겨 줘\n  너: 답1\n  결과: 미리보기 중, 아직 적용 안 함");
  expect(user).toContain('## 적용 전 변경안(operations JSON)\n[{"op_id":"op_01","tool":"block.toggle","target":{"row":2},"input":{"active":false}}]');

  await press("사이트에 적용");
  await screen.findByText("사이트에 적용했습니다.");
  expect(calls("apply_change_set")).toEqual([{id: "1", changeSetId: "c2"}]);

  await ask("하나 더");
  await waitFor(() => expect(calls("ai_ask")).toHaveLength(3));
  expect(calls("ai_ask")[2].user).toContain("결과: 사이트에 적용함");
  expect(calls("ai_ask")[2].user).not.toContain("## 적용 전 변경안");
});

test("이어서 고치다 실패하거나 답만 받으면 앞 미리보기를 그대로 적용할 수 있다", async () => {
  handlers.ai_ask = () => answer([hide]);
  render(<App />);
  await ask("안내 카드 숨겨 줘");
  await button("사이트에 적용");

  let fail = (_: unknown) => {};
  handlers.ai_ask = () => new Promise((_, reject) => { fail = reject; });
  await ask("더 크게");
  await button("중단");
  expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => fail({code: "AI_BUSY", message: "붐빕니다."}));
  await screen.findByText("붐빕니다.");
  expect((await box()).value).toBe("더 크게");

  handlers.ai_ask = () => answer([], "그 블록은 메인 화면에 있습니다.");
  await ask("어디에 있어?");
  await screen.findByText("그 블록은 메인 화면에 있습니다.");
  expect(calls("open_site_view").at(-1).previewUrl).toBe("/?_mublo_site_preview=t");

  await press("사이트에 적용");
  await screen.findByText("사이트에 적용했습니다.");
  expect(calls("apply_change_set")).toEqual([{id: "1", changeSetId: "c1"}]);
});

const rewrite = (html: string) => ({op_id: "op_01", tool: "block.update", note: "지도", target_json: '{"row":1}', input_json: JSON.stringify({columns: [{index: 0, content_type: "html", html_draft: {request: "지도", html, css: ""}}]})});

test("보고 있는 화면을 찍어 함께 보내고, 찍지 못해도 요청은 한다", async () => {
  handlers.ai_ask = () => answer([hide]);
  render(<App />);
  await ask("안내 카드 숨겨 줘");
  await button("사이트에 적용");
  expect(calls("ai_ask")[0].images).toEqual(["data:image/jpeg;base64,x"]);
  expect(calls("ai_ask")[0].user).toContain("첨부한 화면 사진: 1장(사이트 모드: 1번 라이트), 지금 운영 중인 화면(너비 1280px)");

  handlers.capture_site_view = () => { throw {code: "SITE_SHOT_FAILED", message: "못 찍음"}; };
  await ask("하나 더");
  await waitFor(() => expect(calls("ai_ask")).toHaveLength(2));
  expect(calls("ai_ask")[1].images).toEqual([]);
  expect(calls("ai_ask")[1].user).toContain("너는 지금 화면을 보지 못한다");
});

test("내용을 바꾸면 AI 가 미리보기를 보고 한 번만 고친 뒤 다시 확인한다", async () => {
  let made = 0;
  const answers = [answer([rewrite("<p>1</p>")], "지도를 넣습니다."), answer([rewrite("<p>2</p>")], "뭉개져 고쳤습니다."), answer([rewrite("<p>3</p>")], "지도가 보입니다.")];
  handlers.ai_ask = () => answers.shift();
  handlers.validate_plan = () => ({change_set_id: `c${++made}`});
  handlers.preview_change_set = () => ({preview_url: "/?p=1", warnings: ["CSS 를 버렸습니다."]});
  render(<App />);
  await ask("지도 넣어 줘");

  await screen.findByText("지도가 보입니다.");
  await waitFor(async () => expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(false));
  screen.getByText("뭉개져 고쳤습니다.");
  expect(calls("ai_ask")).toHaveLength(3);
  expect(calls("validate_plan")).toHaveLength(2);
  expect(calls("capture_site_view")[1]).toEqual({changed: {touched: [1], known: [1, 2, 3], frames: [], bothThemes: false}});
  expect(calls("ai_ask")[1].user).toContain("사이트가 알린 것: CSS 를 버렸습니다.");
  expect(calls("ai_ask")[1].user).toContain("<p>1</p>");
  expect(calls("ai_ask")[2].user).toContain("이번에는 더 고칠 수 없다");
  await press("사이트에 적용");
  await screen.findByText("사이트에 적용했습니다.");
  expect(calls("apply_change_set")).toEqual([{id: "1", changeSetId: "c2"}]);
});

test("화면을 확인하지 못하거나 건너뛰어도 미리보기는 적용할 수 있다", async () => {
  let made = 0;
  handlers.ai_ask = () => { if (made++) throw {code: "AI_BUSY", message: "붐빕니다."}; return answer([rewrite("<p>1</p>")]); };
  render(<App />);
  await ask("지도 넣어 줘");
  await screen.findByText("AI가 화면을 확인하지 못했습니다. 직접 봐 주세요. (붐빕니다.)");
  expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(false);

  handlers.ai_ask = () => answer([rewrite("<p>2</p>")]);
  let shots = 0;
  let shoot = (_: unknown) => {};
  handlers.capture_site_view = () => (shots++ ? new Promise((resolve) => { shoot = resolve; }) : {images: [], dark: [], width: 1280});
  await ask("다시");
  await press("확인 건너뛰기");
  await act(async () => shoot({images: [], dark: [], width: 1280}));
  await waitFor(async () => expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(false));
  expect(calls("ai_ask")).toHaveLength(3);
});

test("다크모드를 다루는 변경은 라이트와 다크를 모두 찍어 확인한다", async () => {
  const answers = [answer([rewrite('<p>[data-theme="dark"]</p>')]), answer([], "둘 다 잘 보입니다.")];
  handlers.ai_ask = () => answers.shift();
  handlers.capture_site_view = ({changed}) => (changed ? {images: ["a", "b"], dark: [true, false], width: 1280} : {images: ["a"], dark: [true], width: 1280});
  render(<App />);
  await ask("라이트모드도 커버해 줘");
  await screen.findByText("둘 다 잘 보입니다.");
  expect(calls("capture_site_view")[1].changed.bothThemes).toBe(true);
  expect(calls("ai_ask")[1].user).toContain("2장(사이트 모드: 1번 다크, 2번 라이트)");
});

test("화면 확인은 끌 수 있다", async () => {
  handlers.ai_ask = () => answer([rewrite("<p>1</p>")]);
  render(<App />);
  await openSettings("AI");
  fireEvent.click(await screen.findByRole("switch", {name: "만든 화면을 AI가 확인"}));
  await press("설정 닫기");
  await ask("지도 넣어 줘");
  await waitFor(async () => expect((await button("사이트에 적용") as HTMLButtonElement).disabled).toBe(false));
  expect(calls("ai_ask")).toHaveLength(1);
  localStorage.clear();
});

test("AI 가 일하는 동안 설정을 열면 닫은 뒤에 미리보기를 찍는다", async () => {
  let reply = (_: unknown) => {};
  handlers.ai_ask = () => new Promise((resolve) => { reply = resolve; });
  render(<App />);
  await ask("지도 넣어 줘");
  await waitFor(() => expect(calls("ai_ask")).toHaveLength(1));
  await openSettings("AI");
  await act(async () => reply(answer([rewrite("<p>1</p>")])));
  await waitFor(() => expect(calls("preview_change_set")).toHaveLength(1));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(calls("capture_site_view")).toHaveLength(1);
  await press("설정 닫기");
  await waitFor(() => expect(calls("capture_site_view")).toHaveLength(2));
});

test("다른 화면에서 보이는 변경은 그 화면을 열고, 취소하면 원래 화면으로 돌아온다", async () => {
  const page = {op_id: "op_01", tool: "page.add", note: "소개 페이지", target_json: "{}", input_json: '{"page_code":"about"}'};
  handlers.ai_ask = () => answer([page]);
  handlers.preview_change_set = () => ({preview_url: "/?_mublo_site_preview=t", warnings: [], results: {op_01: {page_id: -1, url: "/p/about"}}});
  render(<App />);
  await ask("소개 페이지 만들어 줘");
  await waitFor(() => expect(calls("open_site_view").at(-1)).toEqual({id: "1", path: "/p/about", previewUrl: "/?_mublo_site_preview=t"}));
  // 이어 고쳐도 처음 화면을 기억한다.
  await ask("제목 바꿔 줘");
  await waitFor(() => expect(calls("open_site_view")).toHaveLength(3));
  await waitFor(async () => expect((await button("취소") as HTMLButtonElement).disabled).toBe(false));
  await press("취소");
  expect(calls("open_site_view").at(-1)).toEqual({id: "1", path: "/", previewUrl: undefined});
});

test("새 페이지를 적용하면 그 화면에 남고, 되돌리면 원래 화면으로 간다", async () => {
  handlers.ai_ask = () => answer([{op_id: "op_01", tool: "page.add", note: "", target_json: "{}", input_json: "{}"}]);
  handlers.preview_change_set = () => ({preview_url: "/?t", warnings: [], results: {op_01: {url: "/p/about"}}});
  render(<App />);
  await ask("소개 페이지 만들어 줘");
  await press("사이트에 적용");
  await button("되돌리기");
  expect(calls("open_site_view").at(-1)).toEqual({id: "1", path: "/p/about", previewUrl: undefined});
  await press("되돌리기");
  await waitFor(() => expect(calls("open_site_view").at(-1)).toEqual({id: "1", path: "/", previewUrl: undefined}));
});

test("새 대화는 앞 대화를 AI 에 보내지 않는다", async () => {
  handlers.ai_ask = () => answer([hide]);
  render(<App />);
  await ask("안내 카드 숨겨 줘");
  await button("사이트에 적용");
  expect((await button("새 대화") as HTMLButtonElement).disabled).toBe(true);
  await press("취소");
  await press("새 대화");
  await screen.findByText("어디를 바꿀까요?");
  await ask("다시");
  await waitFor(() => expect(calls("ai_ask")).toHaveLength(2));
  expect(calls("ai_ask")[1].user).not.toContain("안내 카드 숨겨 줘");
});

test("AI 가 바꿀 것이 없다고 답하면 설명만 보여 준다", async () => {
  handlers.ai_ask = () => answer([], "로고는 이 앱에서 바꿀 수 없습니다.");
  render(<App />);
  await ask("로고 바꿔 줘");
  await screen.findByText("로고는 이 앱에서 바꿀 수 없습니다.");
  expect(calls("validate_plan")).toHaveLength(0);
});

test("한글을 조합하는 중의 Enter 로는 보내지 않는다", async () => {
  render(<App />);
  fireEvent.change(await box(), {target: {value: "안"}});
  fireEvent.keyDown(await box(), {key: "Enter", isComposing: true});
  fireEvent.keyDown(await box(), {key: "Enter", shiftKey: true});
  expect(calls("ai_ask")).toHaveLength(0);
});

test("중단하면 적은 글을 돌려준다", async () => {
  let stop = (_: unknown) => {};
  handlers.ai_ask = () => new Promise((_, reject) => { stop = reject; });
  handlers.ai_cancel = () => stop({code: "AI_CANCELLED", message: "중단했습니다."});
  render(<App />);
  await ask("안내 카드 숨겨 줘");
  await press("중단");
  await waitFor(async () => expect((await box()).value).toBe("안내 카드 숨겨 줘"));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("사이트가 거절한 변경안은 켜 둔 경우에만 한 번 더 만들게 한다", async () => {
  handlers.ai_ask = () => answer([hide]);
  handlers.validate_plan = () => { throw {code: "OPERATION_INVALID", message: "그 값은 쓸 수 없습니다."}; };
  render(<App />);
  await ask("숨겨 줘");
  await screen.findByText("그 값은 쓸 수 없습니다.");
  expect(calls("ai_ask")).toHaveLength(1);

  await openSettings("AI");
  fireEvent.click(await screen.findByRole("switch", {name: "거절되면 한 번 더 시도"}));
  await press("설정 닫기");
  await ask("다시 숨겨 줘");
  await waitFor(() => expect(calls("validate_plan")).toHaveLength(3));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  expect(calls("ai_ask")).toHaveLength(3);
  expect(calls("ai_ask")[1].user).not.toContain("그 값은 쓸 수 없습니다.");
  expect(calls("ai_ask")[2].user).toContain("그 값은 쓸 수 없습니다.");
  localStorage.clear();
});

test("로그인하지 않았으면 설정의 AI에서 로그인하게 한다", async () => {
  handlers.ai_account = () => ({signed_in: false, email: null, registered: false});
  handlers.ai_login = () => ({signed_in: true, email: "me@a.example", registered: true});
  render(<App />);
  await press("AI 설정 열기");
  await button("ChatGPT로 로그인");
  expect(screen.queryByRole("button", {name: "다른 계정으로 로그인"})).toBeNull();
  await press("ChatGPT로 로그인");
  await screen.findByText("me@a.example");
  expect(calls("ai_login")).toEqual([{other: false}]);
  await press("설정 닫기");
  await box();
  await screen.findByText("ChatGPT 요금제 사용 중");
});

const paste = async (names: string[], text = "") => fireEvent.paste(await box(), {
  clipboardData: {files: names.map((name) => new File(["x"], name, {type: name.endsWith("txt") ? "text/plain" : "image/png"})), getData: () => text},
});
const sent = (at: number) => calls("ai_ask")[at].images.map((image: string) => image.split(",")[1]);

test("붙여 넣은 그림을 화면 사진 뒤에 붙여 보내고, 적용할 때까지 이어서 보낸다", async () => {
  localStorage.setItem("ai.review", "0");
  handlers.ai_ask = () => answer([hide]);
  render(<App />);
  await paste(["a", "b"]);
  await button("그림 2 빼기");
  await press("그림 1 빼기");
  await ask("이 느낌으로");
  await button("사이트에 적용");
  expect(sent(0)).toEqual(["x", "b"]);
  expect(calls("ai_ask")[0].user).toContain("운영자가 붙인 그림: 1장(이번 요청에 붙인 것 1장)");
  expect(screen.queryByRole("button", {name: /빼기/})).toBeNull();

  await paste(["c", "d", "e", "f", "g"]);
  await screen.findByText("그림은 4장까지 붙일 수 있습니다.");
  await press("그림 4 빼기");
  await ask("이것도 참고해 줘");
  await waitFor(() => expect(calls("ai_ask")).toHaveLength(2));
  expect(sent(1)).toEqual(["x", "b", "c", "d", "e"]);
  expect(calls("ai_ask")[1].user).toContain("4장(지난 요청에 붙인 것 1장, 이번 요청에 붙인 것 3장)");

  await waitFor(async () => expect(((await button("사이트에 적용")) as HTMLButtonElement).disabled).toBe(false));
  await press("사이트에 적용");
  await button("되돌리기");
  await ask("다른 것도 숨겨 줘");
  await waitFor(() => expect(calls("ai_ask")).toHaveLength(3));
  expect(sent(2)).toEqual(["x"]);
  expect(calls("ai_ask")[2].user).toContain("(그림 1장 붙임)");
});

test("AI 가 쓰겠다고 한 그림만 한 번 올리고, 이어서 고칠 때는 다시 올리지 않는다", async () => {
  localStorage.setItem("ai.review", "0");
  handlers.check_site = () => ({scopes, tools: [...tools, {tool: "site.images", target: "{}", input: "{}", summary: "", options: []}], max_operations: 20, preview_minutes: 30});
  handlers.upload_asset = () => ({asset: {asset_id: 31}});
  const logo = {op_id: "op_01", tool: "site.images", note: "로고 바꿈", target_json: "{}", input_json: '{"logo_pc":{"asset_id":"image_2"}}'};
  handlers.ai_ask = () => answer([logo]);
  render(<App />);
  await paste(["a", "b"]);
  await button("그림 2 빼기");
  await ask("두 번째 그림을 로고로");
  await screen.findByText(/이미지 자료에 올렸습니다/);
  expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === "upload_asset").map(([, , options]) => options)).toEqual([{headers: {"x-site": "1", "x-name": "b"}}]);
  expect(calls("validate_plan")[0].operations[0].input).toEqual({logo_pc: {asset_id: 31}});

  await ask("휴대폰에도");
  await waitFor(() => expect(calls("validate_plan")).toHaveLength(2));
  expect(calls("ai_ask")[1].user).toContain("이름: image_1, image_2(이미 올림, asset_id 31)");
  expect(calls("upload_asset")).toHaveLength(1);
});

test("그림을 올리지 못하면 이유를 알리고 변경안을 보내지 않는다", async () => {
  handlers.upload_asset = () => { throw {code: "SITE_TOO_LARGE", message: "너무 큽니다."}; };
  handlers.ai_ask = () => answer([{op_id: "op_01", tool: "banner.add", note: "", target_json: "{}", input_json: '{"asset_id":"image_1"}'}]);
  render(<App />);
  await paste(["a"]);
  await button("그림 1 빼기");
  await ask("배너로 넣어 줘");
  await screen.findByText("붙인 그림을 사이트에 올리지 못했습니다. 너무 큽니다.");
  expect(calls("validate_plan")).toHaveLength(0);
});

test("요청이 실패하면 그림도 돌려주고, 글이 함께 복사됐으면 글을 붙인다", async () => {
  handlers.ai_ask = () => { throw {code: "AI_BUSY", message: "붐빕니다."}; };
  render(<App />);
  await paste(["표"], "엑셀에서 복사한 글");
  expect(screen.queryByRole("button", {name: "그림 1 빼기"})).toBeNull();
  await paste(["메모.txt", "a"]);
  await screen.findByText("그림으로 읽을 수 없는 파일은 뺐습니다.");
  await ask("이 느낌으로");
  await screen.findByText("붐빕니다.");
  await button("그림 1 빼기");
  expect((await box()).value).toBe("이 느낌으로");
});

test("업데이트는 켤 때 확인해 알리고, 창을 여는 동안 사이트 화면을 숨기며, 누를 때만 받는다", async () => {
  handlers.check_update = () => ({version: "9.9.9", notes: "### 고침\n- **그림** 문제"});
  render(<App />);
  await waitFor(() => expect(calls("open_site_view")).toHaveLength(1));
  const notice = await button(`설정${version}업데이트 있음`);
  await act(async () => {});
  vi.mocked(invoke).mockClear();
  fireEvent.click(notice);
  await screen.findByText(/• 그림 문제/);
  expect(calls("place_site_view")).toEqual([{placement: null}]);
  expect(calls("download_update")).toHaveLength(0);

  handlers.download_update = () => { throw {code: "UPDATE_UNTRUSTED", message: "파일이 달라 지웠습니다."}; };
  await press("다운로드");
  await screen.findByText("파일이 달라 지웠습니다.");
  handlers.download_update = () => {};
  await press("다운로드");
  await press("폴더 열기");
  expect(calls("show_update")).toHaveLength(1);
  await press("설정 닫기");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("켤 때 업데이트를 확인하지 못해도 알리지 않고, 직접 확인하면 결과를 알린다", async () => {
  handlers.check_update = () => { throw {code: "UPDATE_FAILED", message: "확인하지 못했습니다."}; };
  render(<App />);
  const label = await button(`설정${version}`);
  await act(async () => {});
  expect(screen.queryByText("확인하지 못했습니다.")).toBeNull();
  fireEvent.click(label);
  fireEvent.click(await screen.findByRole("tab", {name: "업데이트"}));
  await screen.findByText("확인하지 못했습니다.");
  expect(screen.queryByText(/최신 버전입니다/)).toBeNull();
  handlers.check_update = () => null;
  await press("다시 확인");
  await screen.findByText(/최신 버전입니다/);
});

test("로그아웃을 OpenAI에서 확인하지 못하면 알리고, 다른 계정으로 로그인할 수 있다", async () => {
  handlers.ai_logout = () => {
    handlers.ai_account = () => ({signed_in: false, email: null, registered: true});
    return false;
  };
  handlers.ai_login = () => ({signed_in: true, email: "you@a.example", registered: true});
  render(<App />);
  await openSettings("AI");
  await press("로그아웃");
  await screen.findByText(/OpenAI에서도 해제됐는지 확인하지 못했습니다/);
  await press("다른 계정으로 로그인");
  await screen.findByText("you@a.example");
  expect(calls("ai_login")).toEqual([{other: true}]);
  expect(screen.queryByText(/확인하지 못했습니다/)).toBeNull();
});

test("사용 한도에 닿으면 사용량 화면으로 안내한다", async () => {
  handlers.ai_ask = () => { throw {code: "AI_USAGE_LIMIT", message: "한도에 닿았습니다."}; };
  render(<App />);
  await ask("안내 카드 숨겨 줘");
  const notice = (await screen.findByText("한도에 닿았습니다.")).closest("[role=alert]") as HTMLElement;
  fireEvent.click(within(notice).getByRole("button", {name: "사용량 관리"}));
  expect(calls("ai_usage")).toHaveLength(1);
});
