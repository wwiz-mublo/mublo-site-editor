import {useCallback, useEffect, useRef, useState} from "react";
import {
  aiAsk, aiCancel, captureSiteView, checkSite, markSiteView, onSiteView, openSiteView, readSnapshot, toAppError, uploadAsset,
  type AppError, type Changed, type Connection, type Shot, type Site,
} from "./api";
import {AiPanel} from "./AiPanel";
import {ChatPanel} from "./ChatPanel";
import {ErrorNotice} from "./ErrorNotice";
import {GeneralPanel} from "./GeneralPanel";
import {HiddenPanel} from "./HiddenPanel";
import {HistoryPanel} from "./HistoryPanel";
import {MAX_IMAGES, toUpload, type Picture} from "./image";
import {placePictures} from "./pictures";
import {buildPrompt, parseAnswer} from "./prompt";
import {SettingsDialog, type SettingsMenu} from "./SettingsDialog";
import {SiteFrame} from "./SiteFrame";
import {SiteNav} from "./SiteNav";
import {SitePanel} from "./SitePanel";
import {blockOperation, describeAction, pagesOf, rowLabel, rowsOf, type BlockAction, type Row, type Snapshot} from "./snapshot";
import {TextPanel} from "./TextPanel";
import {canRewrite, textOperation, textsOf} from "./texts";
import {Brand, WindowControls} from "./TitleBar";
import {UpdatePanel, type Update} from "./UpdatePanel";
import {useAccount} from "./useAccount";
import {useChanges, type Reviewer} from "./useChanges";
import {Button} from "@/components/ui/button";
import {Spinner} from "@/components/ui/spinner";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";

interface Props {
  site: Site;
  sites: Site[];
  update: Update;
  onSelectSite: (id: string) => void;
  /** 사이트를 더하거나 지웠다. 이 사이트가 남아 있으면 하던 작업은 그대로 둔다. */
  onSitesChanged: () => void;
  onReorderSites: (sites: Site[]) => Promise<void>;
}

/** 사이트가 거절한 변경안을 AI 에 다시 만들게 할지. 사용량이 더 들어 기본은 끈다. */
const RETRY_KEY = "ai.retry";
/** AI 가 만든 화면을 스스로 확인할지. 끄지 않으면 켜져 있다. */
const REVIEW_KEY = "ai.review";

/** 사이트 화면이 열리기를 기다리는 시간 */
const LOAD_LIMIT = 20_000;

function deferred() {
  let finish = () => {};
  const done = new Promise<void>((resolve) => { finish = resolve; });
  return {done, finish};
}

export function Workspace({site, sites, update, onSelectSite, onSitesChanged, onReorderSites}: Props) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [panel, setPanel] = useState<"chat" | "history" | "hidden" | "text">("chat");
  const [path, setPath] = useState("/");
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** 앱이 알고 있는 블록 */
  const known = useRef<Row[]>(undefined);
  const [opened, setOpened] = useState(false);
  const [before, setBefore] = useState(false);

  const state = useAccount();
  const {account, loadError: accountError, load: loadAccount} = state;
  const [retry, setRetry] = useState(() => localStorage.getItem(RETRY_KEY) === "1");
  const [review, setReview] = useState(() => localStorage.getItem(REVIEW_KEY) !== "0");

  const [settings, setSettings] = useState<SettingsMenu | null>(null);
  /** 설정 창을 닫고 사이트 화면이 다시 보이면 끝난다. */
  const hiding = useRef<{done: Promise<void>; finish: () => void}>(undefined);
  const [shooting, setShooting] = useState(false);
  const openSettings = (menu: SettingsMenu) => {
    hiding.current ??= deferred();
    setSettings(menu);
  };

  // 사이트를 바꾸면 하던 AI 요청을 멈추고, 늦게 온 결과가 새 사이트의 화면을 바꾸지 않게 한다.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; void aiCancel(); };
  }, []);

  const pathRef = useRef(path);
  const beforeRef = useRef(false);
  beforeRef.current = before;
  /** 여는 중인 화면이 다 열리면 끝난다. */
  const opening = useRef<{done: Promise<void>; finish: () => void}>(undefined);
  const open = useCallback((next: string, previewUrl?: string) => {
    if (!alive.current) return;
    pathRef.current = next;
    setPath(next);
    opening.current = deferred();
    openSiteView(site.id, next, previewUrl).then(() => setOpened(true), (reason) => setError(toAppError(reason)));
  }, [site.id]);
  const showCurrent = useCallback((previewUrl?: string, path = pathRef.current) => {
    const left = pathRef.current;
    setBefore(false);
    open(path, previewUrl);
    return left;
  }, [open]);

  const changes = useChanges({site, connection, onSnapshot: setSnapshot, onView: showCurrent});
  const {preview} = changes;

  // 늦게 온 이전 응답은 버린다
  const connect = useCallback(() => {
    let current = true;
    setError(null);
    (async () => {
      try {
        const checked = await checkSite(site.id);
        const read = await readSnapshot(site.id);
        if (!current) return;
        setConnection(checked);
        setSnapshot(read);
        open(pathRef.current);
      } catch (reason) {
        if (current) setError(toAppError(reason));
      }
    })();
    return () => { current = false; };
  }, [site.id, open]);
  useEffect(connect, [connect]);

  useEffect(() => {
    const stop = onSiteView((event) => {
      if (event.type === "loading") return setLoading(true);
      if (event.type === "block_picked") {
        setPanel("chat");
        setSelectedId(event.row_id);
        // 앱을 켠 뒤 관리자에서 새로 만들거나 다시 켠 블록이다. 목록을 새로 읽으면 고른 것으로 보인다.
        if (!known.current?.some((r) => r.row_id === event.row_id && r.is_active)) {
          readSnapshot(site.id).then(setSnapshot, () => { /* 다시 누르면 또 읽는다 */ });
        }
        return;
      }
      setLoading(false);
      opening.current?.finish();
      pathRef.current = event.path;
      setPath(event.path);
    });
    return () => void stop.then((off) => off());
  }, [site.id]);

  const rows = snapshot ? rowsOf(snapshot) : [];
  known.current = rows;
  const selected = rows.find((r) => r.row_id === selectedId && r.is_active);
  const hidden = rows.filter((r) => !r.is_active);
  const canPlan = connection?.scopes.includes("site_editor.plan") ?? false;
  const canApply = connection?.scopes.includes("site_editor.apply") ?? false;
  // 미리보기에는 아직 없는 블록이나 옮겨진 블록이 보인다. 적용하거나 취소한 뒤에 고르게 한다.
  const canPick = canPlan && !changes.current;
  const ai = !canPlan ? "notAllowed" : accountError ? "failed" : !account ? "checking" : account.signed_in ? "ready" : "signedOut";

  const siteConnected = (saved: Site, checked: Connection) => {
    onSitesChanged();
    if (saved.id !== site.id) return;
    // 열려 있던 사이트면 하던 작업을 두고 권한만 바꾼다. 연결이 안 되던 사이트면 처음부터 연다.
    if (connection && snapshot && !error) setConnection(checked);
    else connect();
  };

  // 페이지가 바뀌면 스크립트도 새로 시작하므로 로딩이 끝날 때마다 다시 알린다.
  useEffect(() => {
    if (!loading) void markSiteView(picking && canPick, canPick ? (selected?.row_id ?? null) : null);
  }, [loading, picking, canPick, selected?.row_id]);

  const operation = (row: Row, action: BlockAction, from = snapshot) =>
    from && connection && canPlan ? blockOperation(from, row.row_id, action, connection.tools.map((t) => t.tool)) : null;
  const act = (row: Row, action: BlockAction) => {
    setPanel("chat");
    const summary = describeAction(rowLabel(row), action);
    void changes.request(summary, (fresh) => {
      const op = operation(row, action, fresh);
      return op && {summary, operations: [op]};
    });
  };
  const texts = selected && canPick && !selected.has_include && connection?.tools.some((t) => t.tool === "block.update") ? textsOf(selected) : [];
  const saveTexts = (row: Row, edits: Record<string, string>) => {
    setPanel("chat");
    const summary = `‘${rowLabel(row)}’ 블록 글 고치기`;
    void changes.request(summary, (fresh) => {
      const now = rowsOf(fresh).find((r) => r.row_id === row.row_id);
      // 여는 동안 다른 곳에서 고친 내용을 덮어쓰지 않는다.
      const op = now && JSON.stringify(now.columns) === JSON.stringify(row.columns) ? textOperation(now, edits) : null;
      return op && {summary, operations: [op]};
    });
  };
  /** 화면이 다 열린 뒤 찍는다. 찍지 못해도 요청은 할 수 있어 부르는 쪽이 정한다. */
  const shoot = async (changed?: Changed) => {
    await Promise.race([opening.current?.done, new Promise((_, reject) => setTimeout(() => reject({code: "SITE_SHOT_FAILED", message: "사이트 화면이 열리지 않았습니다."}), LOAD_LIMIT))]);
    // 설정 창이 열려 있으면 사이트 화면이 숨어 있다.
    await hiding.current?.done;
    setShooting(true);
    try {
      return await captureSiteView(changed);
    } finally {
      setShooting(false);
    }
  };
  /** 화면을 찍는 중에는 멈출 AI 호출이 아직 없으므로 표시해 두고 보내기 전에 본다. */
  const stopped = useRef(false);
  const stop = () => {
    stopped.current = true;
    void aiCancel();
  };
  /** 이 사이트에 올린 그림의 자료 ID. 이어서 고칠 때 다시 올리지 않는다. */
  const uploaded = useRef(new Map<File, number>());
  const upload = async (picture: Picture) => {
    const known = uploaded.current.get(picture.file);
    if (known) return known;
    if (stopped.current) throw {code: "AI_CANCELLED", message: "중단했습니다."};
    try {
      const {name, bytes} = await toUpload(picture);
      const id = await uploadAsset(site.id, name, bytes);
      uploaded.current.set(picture.file, id);
      return id;
    } catch (reason) {
      // 변경안이 틀린 것이 아니니 AI 에 다시 만들게 하지 않는다.
      throw {code: "IMAGE_UPLOAD_FAILED", message: `붙인 그림을 사이트에 올리지 못했습니다. ${toAppError(reason).message}`};
    }
  };
  const ask = (text: string, images: Picture[]) => {
    stopped.current = false;
    // 미리보기 중에는 고른 블록을 보여 주지 않으므로 AI 에도 알리지 않는다.
    const target = canPick ? selected : undefined;
    const send = async (fresh: Snapshot, shot: Shot | null, options: Omit<NonNullable<Parameters<typeof buildPrompt>[4]>, "selected" | "screen" | "attached">, previewing: boolean) => {
      const row = rowsOf(fresh).find((r) => r.row_id === target?.row_id);
      const screen = shot ? {dark: shot.dark, width: shot.width, preview: previewing} : undefined;
      const earlier = options.conversation?.images ?? [];
      const past = earlier.slice(Math.max(0, earlier.length + images.length - MAX_IMAGES));
      const pictures = [...past, ...images];
      const attached = {past: past.length, now: images.length, assets: pictures.map((p) => uploaded.current.get(p.file))};
      const {system, user, schema, truncated} = buildPrompt(fresh, connection!, text, pathRef.current, {...options, selected: row, screen, attached});
      if (stopped.current) throw {code: "AI_CANCELLED", message: "중단했습니다."};
      try {
        const answer = parseAnswer(await aiAsk(system, user, [...(shot?.images ?? []), ...pictures.map((p) => p.view)], schema), truncated);
        const operations = await placePictures(answer.operations, pictures.length, (at) => upload(pictures[at]!));
        const added = operations === answer.operations ? [] : ["붙인 그림을 사이트의 이미지 자료에 올렸습니다. 취소해도 자료에는 남습니다."];
        return {...answer, operations, notes: [...answer.notes, ...added]};
      } catch (reason) {
        if (toAppError(reason).code === "AI_SIGNED_OUT") loadAccount();
        throw reason;
      }
    };
    const previewing = Boolean(preview) && !before;
    // 보낼 때 보고 있던 화면을 찍는다. 거절돼 다시 만들 때도 같은 사진을 쓴다.
    const seen = shoot().catch(() => null);
    const look: Reviewer = async (fresh, conversation, operations, step) => {
      const touched = operations.map((op) => op.target.row).filter((id) => typeof id === "number");
      const shot = await shoot({touched, known: rowsOf(fresh).map((r) => r.row_id), frames: operations.flatMap((op) => (op.tool === "frame.update" ? [String(op.target.part)] : [])), bothThemes: JSON.stringify(operations).includes("data-theme")});
      if (beforeRef.current) throw {code: "SITE_SHOT_FAILED", message: "변경 전 화면을 보고 있었습니다."};
      return send(fresh, shot, {conversation: {...conversation, draft: operations}, review: step}, true);
    };
    return changes.request(text, async (fresh, conversation, rejection) => send(fresh, await seen, {conversation, rejection}, previewing),
      {thinking: true, retry, images, review: review ? look : undefined, target: target && `row_id ${target.row_id} ${rowLabel(target)}`});
  };

  const pages = snapshot ? pagesOf(snapshot) : [{label: "메인 화면", path: "/"}];
  const listed = pages.some((p) => p.path === path) ? pages : [...pages, {label: decodeURI(path), path}];
  const toChat = () => setPanel("chat");
  const ready = !error && connection && snapshot;
  const tab = panel === "chat" || panel === "history" || (panel === "text" && !selected);

  return (
    <div className="grid h-screen grid-cols-[11rem_minmax(0,1fr)_22.5rem] grid-rows-[auto_minmax(0,1fr)] gap-2 p-2">
      <Brand />
      <div className="col-start-1 row-start-2 grid min-h-0">
        <SiteNav site={site} sites={sites} onSelectSite={onSelectSite} pages={listed} path={path} ready={Boolean(ready)} onOpenPage={(next) => open(next, before ? undefined : preview?.previewUrl)}
          updatable={Boolean(update.found)} shooting={shooting} onOpenSettings={() => openSettings(update.found ? "update" : "general")} />
      </div>

      <SiteFrame visible={opened && !error && !settings} onShown={() => { hiding.current?.finish(); hiding.current = undefined; }} loading={loading && !error} picking={picking} onPickingChange={setPicking} canPick={canPick}
        preview={preview && {before, onChange: (next) => { setBefore(next); open(path, next ? undefined : preview.previewUrl); }}} />

      <WindowControls />
      <div className="col-start-3 row-start-2 grid min-h-0">
        {ready && panel === "hidden" && <HiddenPanel rows={hidden} canShow={(row) => !changes.current && Boolean(operation(row, "show"))} onShow={(row) => act(row, "show")} onClose={toChat} />}
        {ready && panel === "text" && selected && (
          <TextPanel key={selected.row_id} title={rowLabel(selected)} texts={texts} allowed={canRewrite(selected, snapshot.content_types)} onSave={(edits) => saveTexts(selected, edits)} onClose={toChat} />
        )}
        {ready ? (
          // 다른 구획을 여는 동안에도 적던 글이 남도록 대화는 감추기만 한다.
          <Tabs className="island gap-0" hidden={!tab} value={panel === "history" ? panel : "chat"} onValueChange={(next) => setPanel(next as "chat" | "history")}>
            <TabsList className="m-2 w-auto self-stretch">
              <TabsTrigger value="chat">대화</TabsTrigger>
              <TabsTrigger value="history">기록</TabsTrigger>
            </TabsList>
            <TabsContent value="chat" keepMounted className="min-h-0">
              <ChatPanel changes={changes} canApply={canApply} selected={canPick ? selected : undefined} onDeselect={() => setSelectedId(null)}
                can={(row, action) => Boolean(operation(row, action))} onAction={act} onEditText={texts.length > 0 ? () => setPanel("text") : undefined} onAsk={ask} onStop={stop} ai={ai} onOpenAi={() => openSettings("ai")} onRetryAi={loadAccount} hiddenCount={hidden.length} onShowHidden={() => setPanel("hidden")} />
            </TabsContent>
            <TabsContent value="history" className="min-h-0 overflow-y-auto">
              <HistoryPanel siteId={site.id} canRestore={canApply && !changes.current} onRestored={changes.markRestored} />
            </TabsContent>
          </Tabs>
        ) : (
          <section className="island flex flex-col gap-3 p-4" aria-label="사이트 연결 상태">
            {error ? (
              <>
                <ErrorNotice error={error} />
                <Button variant="outline" className="self-start" onClick={connect}>다시 연결</Button>
              </>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />사이트에 연결하고 있습니다.</p>
            )}
          </section>
        )}
      </div>

      <SettingsDialog menu={settings} onMenu={setSettings} updatable={Boolean(update.found)} panels={{
        general: <GeneralPanel />,
        ai: <AiPanel state={state} busy={Boolean(changes.current)}
          retry={retry} onRetryChange={(next) => { setRetry(next); localStorage.setItem(RETRY_KEY, next ? "1" : "0"); }}
          review={review} onReviewChange={(next) => { setReview(next); localStorage.setItem(REVIEW_KEY, next ? "1" : "0"); }} />,
        site: <SitePanel sites={sites} current={site} onConnected={siteConnected} onRemoved={onSitesChanged} onReorder={onReorderSites} />,
        update: <UpdatePanel update={update} />,
      }} />
    </div>
  );
}
