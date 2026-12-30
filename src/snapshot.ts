/** `GET snapshot` 에서 화면이 쓰는 부분. 전체 규격은 mublo 의 docs/reference/site-editor-protocol.md. */
export interface Snapshot {
  site_revision: number;
  site: unknown;
  blocks: {positions: string[]; slots: Slot[]; pages: BlockPage[]};
  /** 메인 메뉴. 푸터·유틸리티 메뉴는 menu_lists 에 있다. */
  menus: Menu[];
  boards: {groups: unknown[]; boards: Board[]} | null;
  content_types: ContentType[];
  // 아래는 MUBLO 버전과 켜진 플러그인에 따라 없을 수 있다.
  display_fields?: Record<string, unknown>;
  /** 푸터·유틸리티 메뉴의 지금 순서(item_id)와 넣을 수 있는 메뉴 항목 */
  menu_lists?: {footer: number[]; utility: number[]; items: MenuItem[]; truncated: boolean};
  frames?: {header: Frame; footer: Frame; tokens: Array<{name: string; kind: string; label: string}>};
  policies?: Policy[];
  policy_facts?: unknown;
  assets?: Array<{asset_id: number; title: string | null; width: number | null; height: number | null}>;
  extensions?: Record<string, unknown>;
}

interface ContentType {
  content_type: string;
  editable: boolean;
  /** links: 링크로 남는 주소의 시작. 없는 MUBLO(1.13.0)는 사이트 안 주소만 남긴다. */
  rules?: {elements?: string[]; links?: string[]; /** 링크에 남는 target. 없으면 모두 지운다. */ link_targets?: string[]};
  items?: {candidates?: unknown[]; more?: boolean};
}

export interface Frame {
  source: string;
  skin?: string | null;
  html: string;
  css: string;
  has_js: boolean;
  has_unpublished_draft: boolean;
}

interface Policy {
  policy_id: number;
  type: string;
  slug: string;
  title: string;
  version: string;
  is_active: boolean;
  is_placeholder: boolean;
}

interface Menu {
  placement_id: number;
  menu_code: string;
  parent_code: string | null;
  depth: number;
  label: string;
  url: string | null;
  is_active: boolean;
  system: boolean;
  locked: boolean;
}

interface MenuItem {
  item_id: number;
  label: string;
  url: string | null;
  visibility: string;
  is_active: boolean;
  pair_code: string | null;
}

interface Board {
  board_id: number;
  board_slug: string;
  board_name: string;
  group_id: number;
  is_active: boolean;
  settings?: {board_skin?: string};
}

export interface Slot {
  slot: {position?: string; menu?: string; page_id?: number};
  rows: Row[];
}

interface BlockPage extends Slot {
  title: string;
  url: string;
  page_code?: string;
  is_active?: boolean;
  settings?: unknown;
}

export interface Row {
  row_id: number;
  admin_title: string | null;
  is_active: boolean;
  has_include: boolean;
  columns: Column[];
}

export interface Column {
  index: number;
  content_type: string;
  editable: boolean;
  html?: string | null;
  css?: string | null;
  title?: unknown;
  skin?: string;
  items?: unknown;
  images?: unknown;
  display?: unknown;
  config?: unknown;
}

export interface Operation {
  op_id: string;
  tool: string;
  target: Record<string, unknown>;
  input: Record<string, unknown>;
}

export interface Page {
  label: string;
  path: string;
}

/** 화면 선택 목록. 메인, 블록 페이지, 메뉴 순서이고 같은 주소는 한 번만 넣는다. */
export function pagesOf(snapshot: Snapshot): Page[] {
  const pages = [
    {label: "메인 화면", path: "/"},
    ...snapshot.blocks.pages.map((p) => ({label: p.title, path: p.url})),
    ...snapshot.menus.map((m) => ({label: m.label, path: m.url ?? ""})),
  ];
  return pages.filter((page, i) => /^\/(?!\/)/.test(page.path) && pages.findIndex((p) => p.path === page.path) === i);
}

const slotsOf = (snapshot: Snapshot): Slot[] => [...snapshot.blocks.slots, ...snapshot.blocks.pages];

export const rowsOf = (snapshot: Snapshot): Row[] => slotsOf(snapshot).flatMap((slot) => slot.rows);

export function rowLabel(row: Row): string {
  if (row.admin_title) return row.admin_title;
  const text = row.columns.map((c) => c.html ?? "").join(" ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return text ? (text.length > 24 ? `${text.slice(0, 24)}…` : text) : `블록 ${row.row_id}`;
}

/**
 * 바뀐 것이 다른 화면에서만 보이면 그 화면의 주소. 지금 화면에서 볼 수 있으면 undefined.
 * `results` 는 미리보기가 알려 준 작업별 결과다.
 */
export function landingOf(snapshot: Snapshot, operations: Operation[], results: Record<string, {url?: unknown} | undefined> = {}): string | undefined {
  const made = (op: Operation) => {
    const url = results[op.op_id]?.url;
    return typeof url === "string" && /^\/(?!\/)/.test(url) ? url : undefined;
  };
  const added = operations.find((op) => op.tool === "page.add");
  if (added) return made(added);
  if (operations.some((op) => /^(block|frame|menu|menu_list|theme)\./.test(op.tool) || op.tool === "site.update" || op.tool === "site.images")) return undefined;
  for (const op of operations) {
    const slug = snapshot.policies?.find((p) => p.policy_id === op.target.policy)?.slug;
    const url = op.tool === "page.update" ? snapshot.blocks.pages.find((p) => p.slot.page_id === op.target.page)?.url
      : op.tool.startsWith("policy.") ? made(op) ?? (slug && `/policy/view/${slug}`)
      : op.tool.startsWith("faq") ? "/faq"
      : op.tool.startsWith("popup.") ? "/" : undefined;
    if (url) return url;
  }
}

export type BlockAction = "up" | "down" | "hide" | "show" | "duplicate" | "remove";

const tools: Record<BlockAction, string> = {
  up: "block.move", down: "block.move", hide: "block.toggle", show: "block.toggle", duplicate: "block.duplicate", remove: "block.remove",
};

/** 블록 하나를 고치는 operation. 할 수 없으면 null(끝에 있는 블록 옮기기, include 블록, 사이트에 없는 도구). */
export function blockOperation(snapshot: Snapshot, rowId: number, action: BlockAction, allowed: string[]): Operation | null {
  const rows = slotsOf(snapshot).find((slot) => slot.rows.some((r) => r.row_id === rowId))?.rows;
  const row = rows?.find((r) => r.row_id === rowId);
  if (!rows || !row || row.has_include || !allowed.includes(tools[action])) return null;

  let input: Record<string, unknown> = {};
  if (action === "hide" || action === "show") input = {active: action === "show"};
  if (action === "up" || action === "down") {
    // 숨긴 블록은 화면에 없으니 건너뛴다. 하나 옮겼는데 그대로 보이면 안 된다.
    const visible = rows.filter((r) => r.is_active || r === row);
    const neighbor = visible[visible.indexOf(row) + (action === "up" ? -1 : 1)];
    if (!neighbor) return null;
    input = {place: {[action === "up" ? "before" : "after"]: neighbor.row_id}};
  }
  return {op_id: "op_01", tool: tools[action], target: {row: rowId}, input};
}

export function describeAction(label: string, action: BlockAction): string {
  const verbs: Record<BlockAction, string> = {
    up: "위로 옮기기", down: "아래로 옮기기", hide: "숨기기", show: "다시 보이기", duplicate: "복제하기", remove: "삭제하기",
  };
  return `‘${label}’ 블록 ${verbs[action]}`;
}
