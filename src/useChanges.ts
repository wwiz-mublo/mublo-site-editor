import {useCallback, useEffect, useRef, useState} from "react";
import {
  applyChangeSet, previewChangeSet, readChangeSet, readSnapshot, restoreChangeSet, toAppError, validatePlan,
  type AppError, type Connection, type Site,
} from "./api";
import type {Conversation, Rejection, Review} from "./prompt";
import {MAX_IMAGES, type Picture} from "./image";
import {landingOf, type Operation, type Snapshot} from "./snapshot";

export type ChangeStatus = "preparing" | "thinking" | "answered" | "checking" | "previewed" | "applying" | "applied" | "restoring" | "restored" | "replaced" | "cancelled" | "expired" | "failed";

export interface Change {
  key: number;
  /** 사용자가 시킨 말 */
  request: string;
  /** 요청할 때 고른 블록 */
  target?: string;
  /** 요청에 붙인 그림 */
  images?: Picture[];
  status: ChangeStatus;
  /** AI 의 설명과 작업 목록 */
  reply?: string;
  notes?: string[];
  operations?: Operation[];
  /** AI 가 미리보기 화면을 보고 한 말 */
  checks?: string[];
  changeSetId?: string;
  previewUrl?: string;
  expiresAt?: number;
  warnings: string[];
  error?: AppError;
}

export interface Plan {
  summary: string;
  operations: Operation[];
  reply?: string;
  notes?: string[];
}

/** 방금 읽은 스냅샷으로 변경안을 만든다. 만들 수 없으면 null. */
export type Planner = (snapshot: Snapshot, conversation: Conversation, rejection?: Rejection) => Plan | null | Promise<Plan>;

/** 미리보기 화면을 AI 에 보여 주고 확인받는다. 고칠 것이 있으면 새 변경안을 준다. */
export type Reviewer = (snapshot: Snapshot, conversation: Conversation, operations: Operation[], review: Review) => Promise<Plan>;

/** 변경안을 고치면 되는 거절(422) */
const fixable = ["PLAN_SCHEMA_INVALID", "TOOL_NOT_SUPPORTED", "OPERATION_INVALID", "REFERENCE_INVALID", "TARGET_NOT_FOUND", "CONTENT_REJECTED", "OPERATION_FAILED"];

/** 이 상태인 변경이 있으면 끝날 때까지 다른 일을 받지 않는다. */
const busy: ChangeStatus[] = ["preparing", "thinking", "checking", "applying", "restoring"];

const outcomes: Record<ChangeStatus, string> = {
  preparing: "진행 중", thinking: "진행 중", applying: "진행 중", restoring: "진행 중",
  checking: "미리보기 중, 아직 적용 안 함",
  answered: "바꾼 것 없음",
  previewed: "미리보기 중, 아직 적용 안 함",
  expired: "미리보기 시간이 지남, 적용 안 함",
  applied: "사이트에 적용함",
  restored: "적용했다가 되돌림",
  replaced: "적용하지 않고 다음 요청에서 이어 고침",
  cancelled: "적용하지 않고 버림",
  failed: "적용하지 못함",
};

/** 마무리되어 다음 요청이 이어받지 않는 상태 */
const closed: ChangeStatus[] = ["applied", "restored", "cancelled"];

/** AI 에 넘길 지난 대화. 변경안을 만들지 못한 요청은 적은 글을 돌려주므로 넣지 않는다. */
function conversationOf(changes: Change[]): Conversation & {base?: Change} {
  const past = changes.filter((c) => c.changeSetId || c.status === "answered");
  const last = past.findLast((c) => c.status !== "answered");
  const base = last && ["previewed", "expired", "failed"].includes(last.status) ? last : undefined;
  return {
    // 고치던 일이 이어지는 동안에는 앞에서 붙인 그림을 다시 보여 준다. AI 는 요청마다 처음부터 본다.
    images: past.slice(past.findLastIndex((c) => closed.includes(c.status)) + 1).flatMap((c) => c.images ?? []).slice(-MAX_IMAGES),
    turns: past.map(({request, target, images, reply, checks = [], warnings, status}) => ({request, target, images: images?.length, reply: [reply, ...checks].filter(Boolean).join(" "), warnings, outcome: outcomes[status]})),
    draft: base?.operations,
    base,
  };
}

/** 내용이나 디자인을 새로 만든 작업. 이동·숨김처럼 결과가 정해진 작업은 화면을 확인하지 않아 사용량을 아낀다. */
const changesLook = ({tool, input}: Operation) => Array.isArray(input.columns) || ["theme.apply", "frame.update", "site.images", "popup.add", "popup.update"].includes(tool);

/** 만료된 미리보기는 오류 없이 운영 화면으로 바뀐다. 그 전에 앱이 먼저 끝낸다. */
const EXPIRY_MARGIN = 30_000;

/** 응답을 못 받아 처리됐는지 알 수 없는 오류 */
const unknownOutcome = ["SITE_TIMEOUT", "SITE_UNREACHABLE", "SITE_RESPONSE_INVALID"];

interface Options {
  site: Site;
  connection: Connection | null;
  onSnapshot: (snapshot: Snapshot) => void;
  /** 미리보기 주소를 열거나, 없으면 운영 화면으로 돌아간다. `path` 가 있으면 그 화면으로 옮긴다. 옮기기 전 화면의 주소를 돌려준다. */
  onView: (previewUrl?: string, path?: string) => string;
}

/**
 * 요청 하나가 변경안 하나다: 스냅샷 → 검증 → 미리보기 → 사용자가 적용 → 필요하면 되돌리기.
 * AI 요청은 적용하지 않은 미리보기에 이어서 할 수 있고, 새 변경안이 그 미리보기를 통째로 대신한다.
 */
export function useChanges({site, connection, onSnapshot, onView}: Options) {
  const [changes, setChanges] = useState<Change[]>([]);
  const nextKey = useRef(1);
  const running = useRef(false);
  const latest = useRef<Snapshot>(undefined);
  /** 미리보기가 다른 화면을 열었을 때 돌아갈 주소. 새 페이지는 적용하지 않으면 없는 주소가 된다. */
  const origins = useRef(new Map<number, string>());
  const working = changes.find((c) => busy.includes(c.status));
  const preview = changes.find((c) => ["previewed", "checking", "applying"].includes(c.status));
  const current = working ?? preview;

  const update = useCallback((key: number, patch: Partial<Change>) => {
    setChanges((all) => all.map((c) => (c.key === key ? {...c, ...patch} : c)));
  }, []);

  /** 겹쳐 누른 요청은 버린다. */
  async function exclusively(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    try { await work(); } finally { running.current = false; }
  }

  async function showPreview(key: number, changeSetId: string, operations: Operation[], base?: Change) {
    const started = Date.now();
    const made = await previewChangeSet(site.id, changeSetId);
    // 앞에 붙은 작업 번호(op_01: )는 사용자에게 뜻이 없다.
    const warnings = [...new Set(made.warnings.map((w) => w.replace(/^op_\d+: /, "")))];
    update(key, {
      status: "previewed", changeSetId, previewUrl: made.preview_url, warnings, error: undefined,
      expiresAt: started + (connection?.preview_minutes ?? 0) * 60_000 - EXPIRY_MARGIN,
    });
    if (base && base.status !== "failed") update(base.key, {status: "replaced"});
    const origin = origins.current.get(key) ?? (base && origins.current.get(base.key));
    const landing = latest.current && landingOf(latest.current, operations, made.results);
    const left = onView(made.preview_url, landing ?? origin);
    if (landing ?? origin) origins.current.set(key, origin ?? left);
    return warnings;
  }

  /**
   * 미리보기를 AI 가 보고 요청과 다르면 한 번 고친 뒤, 고친 화면을 다시 보고 결과를 말한다.
   * 확인하지 못해도 이미 만든 미리보기는 그대로 쓸 수 있다.
   */
  async function check(key: number, review: Reviewer, snapshot: Snapshot, conversation: Conversation, operations: Operation[], warnings: string[]) {
    const checks: string[] = [];
    const say = (text: string) => { checks.push(text); update(key, {checks: [...checks]}); };
    try {
      for (const final of [false, true]) {
        update(key, {status: "checking"});
        const seen = await review(snapshot, conversation, operations, {warnings, final});
        if (seen.reply) say(seen.reply);
        if (final || seen.operations.length === 0) break;
        const {change_set_id} = await validatePlan(site.id, seen.summary, snapshot.site_revision, seen.operations);
        warnings = await showPreview(key, change_set_id, seen.operations);
        operations = seen.operations;
        update(key, {operations, notes: seen.notes});
      }
    } catch (reason) {
      const {code, message} = toAppError(reason);
      if (code !== "AI_CANCELLED") {
        say(checks.length > 0 ? `고친 모습은 확인하지 못했습니다. 화면을 직접 봐 주세요. (${message})` : `AI가 화면을 확인하지 못했습니다. 직접 봐 주세요. (${message})`);
      }
    }
    update(key, {status: "previewed"});
  }

  async function read() {
    const snapshot = await readSnapshot(site.id);
    latest.current = snapshot;
    onSnapshot(snapshot);
    return snapshot;
  }

  async function refresh(path?: string) {
    onView(undefined, path);
    try { await read(); } catch { /* 다음 요청이 어차피 새로 읽는다 */ }
  }

  /**
   * 미리보기까지 갔거나 AI 가 바꿀 것이 없다고 답했으면 true.
   * `thinking` 은 AI 에 묻는 요청이다. 지난 대화와 적용하지 않은 변경안을 이어받는다.
   * `review` 가 있으면 미리보기 화면을 AI 가 직접 확인한다.
   * `retry` 면 사이트가 변경안을 거절했을 때 이유를 붙여 한 번 더 만들게 한다.
   */
  async function request(text: string, plan: Planner, {thinking = false, retry = false, target, images = [], review}: {thinking?: boolean; retry?: boolean; target?: string; images?: Picture[]; review?: Reviewer} = {}): Promise<boolean> {
    let done = false;
    await exclusively(async () => {
      if (thinking ? working : current) return;
      const {base, ...conversation} = conversationOf(changes);
      const key = nextKey.current++;
      setChanges((all) => [...all, {key, request: text, target, images, status: "preparing", warnings: []}]);
      try {
        const snapshot = await read();
        let rejection: Rejection | undefined;
        for (;;) {
          if (thinking) update(key, {status: "thinking"});
          const made = await plan(snapshot, conversation, rejection);
          if (!made) throw {code: "PLAN_OUTDATED", message: "그 사이 사이트가 바뀌어 이 작업을 할 수 없습니다. 화면을 확인하고 다시 해 주세요."};
          const {summary, operations, reply, notes} = made;
          update(key, {reply, notes, operations, status: operations.length > 0 ? "preparing" : "answered"});
          try {
            if (operations.length > 0) {
              const {change_set_id} = await validatePlan(site.id, summary, snapshot.site_revision, operations);
              const warnings = await showPreview(key, change_set_id, operations, thinking ? base : undefined);
              if (review && operations.some(changesLook)) await check(key, review, snapshot, conversation, operations, warnings);
            }
            break;
          } catch (reason) {
            const {code, message} = toAppError(reason);
            if (!retry || rejection || !fixable.includes(code)) throw reason;
            rejection = {message, operations};
          }
        }
        done = true;
      } catch (reason) {
        const error = toAppError(reason);
        update(key, error.code === "AI_CANCELLED" ? {status: "cancelled"} : {status: "failed", error});
      }
    });
    return done;
  }

  const previewAgain = (change: Change) => exclusively(async () => {
    if (current || !change.changeSetId) return;
    update(change.key, {status: "preparing"});
    try {
      await showPreview(change.key, change.changeSetId, change.operations ?? []);
    } catch (reason) {
      update(change.key, {status: "failed", error: toAppError(reason)});
    }
  });

  const expire = useCallback((change: Change) => {
    update(change.key, {status: "expired"});
    onView(undefined, origins.current.get(change.key));
  }, [update, onView]);

  const cancel = (change: Change) => {
    update(change.key, {status: "cancelled"});
    onView(undefined, origins.current.get(change.key));
  };

  /** 응답을 못 받았으면 사이트에 물어 실제로 처리됐는지 확인한다. 처리됐으면 null. */
  async function run(change: Change, action: typeof applyChangeSet, done: "applied" | "restored"): Promise<AppError | null> {
    try {
      await action(site.id, change.changeSetId!);
      return null;
    } catch (reason) {
      const error = toAppError(reason);
      const actual = unknownOutcome.includes(error.code) ? await readChangeSet(site.id, change.changeSetId!).catch(() => null) : null;
      return actual?.status === done ? null : error;
    }
  }

  const apply = (change: Change) => exclusively(async () => {
    // PC 가 잠들었다 깨면 타이머가 늦을 수 있어 누른 시점에 다시 본다.
    if (Date.now() >= (change.expiresAt ?? 0)) return expire(change);
    update(change.key, {status: "applying", error: undefined});
    const error = await run(change, applyChangeSet, "applied");
    if (error && unknownOutcome.includes(error.code)) {
      // 연결 문제면 미리보기를 남겨 다시 누를 수 있게 한다.
      return update(change.key, {status: "previewed", error});
    }
    update(change.key, error ? {status: "failed", error} : {status: "applied"});
    await refresh(error ? origins.current.get(change.key) : undefined);
  });

  const restore = (change: Change) => exclusively(async () => {
    if (current) return;
    update(change.key, {status: "restoring", error: undefined});
    const error = await run(change, restoreChangeSet, "restored");
    if (error) return update(change.key, {status: "applied", error});
    update(change.key, {status: "restored"});
    await refresh(origins.current.get(change.key));
  });

  const expiring = preview?.status === "previewed" ? preview : undefined;
  useEffect(() => {
    if (!expiring?.expiresAt) return;
    const timer = setTimeout(() => expire(expiring), Math.max(0, expiring.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiring, expire]);

  /** 기록 화면에서 되돌린 묶음을 대화에도 맞춘다. */
  const markRestored = (changeSetId: string) => {
    setChanges((all) => all.map((c) => (c.changeSetId === changeSetId ? {...c, status: "restored"} : c)));
    void refresh();
  };

  /** 앞 대화를 잊고 새로 시작한다. 적용한 변경은 기록 화면에서 되돌릴 수 있다. */
  const clear = () => {
    if (!current) setChanges([]);
  };

  return {changes, current, working, preview, clear, request, previewAgain, cancel, apply, restore, markRestored};
}
