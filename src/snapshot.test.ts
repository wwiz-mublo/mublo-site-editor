import {expect, test} from "vitest";
import {landingOf, blockOperation, pagesOf, rowLabel, type Row, type Snapshot} from "./snapshot";

const row = (row_id: number, more: Partial<Row> = {}): Row => ({row_id, admin_title: `블록${row_id}`, is_active: true, has_include: false, columns: [], ...more});
const snapshot = (rows: Row[]): Snapshot => ({
  site_revision: 1,
  site: {},
  blocks: {
    positions: [],
    slots: [{slot: {position: "topbar"}, rows: []}, {slot: {position: "index"}, rows}],
    pages: [{slot: {page_id: 9}, title: "소개", url: "/p/about", rows: [row(90)]}],
  },
  menus: ["/", "/p/about", "/board/notice", "https://b.example", "//b.example", null].map((url, i) => (
    {placement_id: i, menu_code: `m${i}`, parent_code: null, depth: 1, label: `메뉴${i}`, url, is_active: true, system: false, locked: false})),
  boards: null,
  content_types: [],
});
const all = ["block.move", "block.toggle", "block.remove", "block.duplicate"];

test("화면 목록은 이 사이트 주소만 한 번씩 담는다", () => {
  expect(pagesOf(snapshot([])).map((p) => p.path)).toEqual(["/", "/p/about", "/board/notice"]);
});

test("옮길 때 숨긴 블록은 건너뛰고, 끝에서는 옮기지 않는다", () => {
  const s = snapshot([row(1), row(2, {is_active: false}), row(3)]);
  expect(blockOperation(s, 3, "up", all)).toEqual({op_id: "op_01", tool: "block.move", target: {row: 3}, input: {place: {before: 1}}});
  expect(blockOperation(s, 1, "down", all)?.input).toEqual({place: {after: 3}});
  expect(blockOperation(s, 1, "up", all)).toBeNull();
  expect(blockOperation(s, 3, "down", all)).toBeNull();
});

test("include 블록, 없는 블록, 사이트에 없는 도구는 만들지 않는다", () => {
  const s = snapshot([row(1, {has_include: true}), row(2)]);
  expect(blockOperation(s, 1, "remove", all)).toBeNull();
  expect(blockOperation(s, 7, "remove", all)).toBeNull();
  expect(blockOperation(s, 2, "remove", ["block.move"])).toBeNull();
  expect(blockOperation(s, 2, "hide", all)?.input).toEqual({active: false});
});

test("이름 없는 블록은 내용으로 부른다", () => {
  expect(rowLabel(row(1, {admin_title: "", columns: [{index: 0, content_type: "html", editable: true, html: "<h2>여름 <b>세일</b></h2>"}]}))).toBe("여름 세일");
  expect(rowLabel(row(5, {admin_title: null}))).toBe("블록 5");
});

test("바뀐 것이 다른 화면에만 보이면 그 화면의 주소를 준다", () => {
  const from = {blocks: {slots: [], pages: [{slot: {page_id: 9}, title: "소개", url: "/p/about", rows: []}]}, menus: [], policies: [{policy_id: 2, slug: "privacy"}]} as unknown as Snapshot;
  const op = (tool: string, target = {}, op_id = "op_01") => ({op_id, tool, target, input: {}});
  expect(landingOf(from, [op("page.add"), op("block.add")], {op_01: {url: "/p/new"}})).toBe("/p/new");
  expect(landingOf(from, [op("page.add")], {op_01: {url: "//evil.example"}})).toBeUndefined();
  expect(landingOf(from, [op("page.update", {page: 9})])).toBe("/p/about");
  expect(landingOf(from, [op("menu_list.update", {list: "footer"}), op("page.update", {page: 9})])).toBeUndefined();
  expect(landingOf(from, [op("company.update"), op("policy.update", {policy: 2})])).toBe("/policy/view/privacy");
  expect(landingOf(from, [op("faq_category.add"), op("faq.add")])).toBe("/faq");
  expect(landingOf(from, [op("popup.add")])).toBe("/");
  expect(landingOf(from, [op("banner.add"), op("block.add")])).toBeUndefined();
  expect(landingOf(from, [op("popup.add"), op("frame.update")])).toBeUndefined();
});
