import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import type {Operation, Snapshot} from "./snapshot";

export interface Site {
  id: string;
  origin: string;
}

export interface Connection {
  scopes: string[];
  tools: Tool[];
  max_operations: number;
  preview_minutes: number;
  /** 사이트의 MUBLO 버전. 1.13.0 은 알려 주지 않는다. */
  mublo_version: string | null;
}

export interface Tool {
  tool: string;
  target: string;
  input: string;
  summary: string;
  options: Record<string, unknown> | [];
}

export interface AiAccount {
  signed_in: boolean;
  email: string | null;
  /** 전에 로그인한 계정으로 이어서 로그인하게 된다 */
  registered: boolean;
}

export interface AppError {
  code: string;
  message: string;
}

export const listSites = () => invoke<Site[]>("list_sites");
/** 목록 순서를 저장한다. */
export const reorderSites = (ids: string[]) => invoke<void>("reorder_sites", {ids});
export const connectSite = (url: string, clientId: string, secret: string) =>
  invoke<{site: Site; connection: Connection}>("connect_site", {url, clientId, secret});
export const checkSite = (id: string) => invoke<Connection>("check_site", {id});
export const removeSite = (id: string) => invoke<void>("remove_site", {id});

export type ChangeSetStatus = "validated" | "previewed" | "applied" | "restored";

export interface ChangeSet {
  change_set_id: string;
  status: ChangeSetStatus;
  summary: string;
  created_at: string;
  applied_at: string | null;
}

export interface Preview {
  preview_url: string;
  warnings: string[];
  /** 작업별 결과. 새로 만든 페이지의 주소 등이 있다. */
  results?: Record<string, {url?: unknown}>;
}

export const readSnapshot = (id: string) => invoke<Snapshot>("read_snapshot", {id});
export const listChangeSets = (id: string) => invoke<{change_sets: ChangeSet[]}>("list_change_sets", {id});
export const readChangeSet = (id: string, changeSetId: string) => invoke<ChangeSet>("read_change_set", {id, changeSetId});
/** 그림을 사이트의 이미지 자료에 올린다. 같은 파일이면 있던 자료를 돌려준다. */
export const uploadAsset = async (id: string, name: string, bytes: Uint8Array) =>
  (await invoke<{asset: {asset_id: number}}>("upload_asset", bytes, {headers: {"x-site": id, "x-name": encodeURIComponent(name)}})).asset.asset_id;
export const validatePlan = (id: string, summary: string, revision: number, operations: Operation[]) =>
  invoke<{change_set_id: string}>("validate_plan", {id, summary, revision, operations});
export const previewChangeSet = (id: string, changeSetId: string) => invoke<Preview>("preview_change_set", {id, changeSetId});
export const applyChangeSet = (id: string, changeSetId: string) => invoke<unknown>("apply_change_set", {id, changeSetId});
export const restoreChangeSet = (id: string, changeSetId: string) => invoke<unknown>("restore_change_set", {id, changeSetId});

export interface Placement {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
  /** 모서리를 둥글게 자를 반지름 */
  radius: number;
}

export type SiteViewEvent =
  | {type: "loading"}
  | {type: "loaded"; path: string}
  | {type: "block_picked"; row_id: number};

/** previewUrl 이 없으면 운영 화면을 연다. */
export const openSiteView = (id: string, path: string, previewUrl?: string) => invoke<void>("open_site_view", {id, path, previewUrl});
export const placeSiteView = (placement: Placement | null) => invoke<void>("place_site_view", {placement});
export const markSiteView = (picking: boolean, rowId: number | null) => invoke<void>("mark_site_view", {picking, rowId});
export const reloadSiteView = () => invoke<void>("reload_site_view");
/** 바뀐 블록을 찾는 데 쓰는 행 ID. known 은 변경 전에 있던 행이다. */
export interface Changed {
  touched: number[];
  /** 바꾼 헤더·푸터 */
  frames: string[];
  known: number[];
  /** 라이트와 다크 모습을 모두 찍을지 */
  bothThemes: boolean;
}

export interface Shot {
  images: string[];
  /** 그림마다 다크 모습인지 */
  dark: boolean[];
  width: number;
}

/** 보이는 사이트 화면을 찍는다. changed 를 주면 바뀐 블록이 보이는 자리로 옮겨 가며 찍는다. */
export const captureSiteView = (changed?: Changed) => invoke<Shot>("capture_site_view", {changed});
export const onSiteView = (handler: (event: SiteViewEvent) => void) => listen<SiteViewEvent>("site-view", (e) => handler(e.payload));

export const aiAccount = () => invoke<AiAccount>("ai_account");
/** 브라우저를 열고, 사용자가 로그인을 마칠 때까지 기다린다. other 면 전에 쓰던 계정과 관계없이 새로 로그인한다. */
export const aiLogin = (other: boolean) => invoke<AiAccount>("ai_login", {other});
/** OpenAI 에서도 해제한 것을 확인했으면 true. 이 PC 의 로그인 정보는 어느 쪽이든 지운다. */
export const aiLogout = () => invoke<boolean>("ai_logout");
/** ChatGPT 의 사용량 화면을 브라우저로 연다. */
export const aiUsage = () => invoke<void>("ai_usage");
export const aiAsk = (system: string, user: string, images: string[], schema: unknown) => invoke<string>("ai_ask", {system, user, images, schema});
/** 진행 중인 로그인이나 요청을 멈춘다. 기다리던 호출은 AI_CANCELLED 로 끝난다. */
export const aiCancel = () => invoke<void>("ai_cancel");

export interface Available {
  version: string;
  notes: string;
}

/** GitHub 의 최신 릴리즈를 확인한다. 새 버전이 없으면 null. */
export const checkUpdate = () => invoke<Available | null>("check_update");
/** 확인한 버전의 설치 파일을 다운로드 폴더에 받는다. 확인값이 다르면 지우고 UPDATE_UNTRUSTED 로 끝난다. */
export const downloadUpdate = () => invoke<void>("download_update");
/** 받기를 멈춘다. 기다리던 호출은 UPDATE_CANCELLED 로 끝난다. */
export const cancelUpdate = () => invoke<void>("cancel_update");
/** 받은 파일을 탐색기에서 보여 준다. */
export const showUpdate = () => invoke<void>("show_update");
export const onUpdateProgress = (handler: (percent: number) => void) => listen<number>("update-progress", (e) => handler(e.payload));

export function toAppError(reason: unknown): AppError {
  if (typeof reason === "object" && reason !== null && "code" in reason && "message" in reason) {
    return {code: String(reason.code), message: String(reason.message)};
  }
  return {code: "UNKNOWN", message: "앱에서 문제가 생겼습니다. 다시 시도해 주세요."};
}
