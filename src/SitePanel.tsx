import {useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode} from "react";
import {ChevronLeftIcon, ChevronRightIcon, GripVerticalIcon, PlusIcon} from "lucide-react";
import {checkSite, removeSite, toAppError, type AppError, type Connection, type Site} from "./api";
import {ConnectForm} from "./ConnectForm";
import {ErrorNotice} from "./ErrorNotice";
import {hostOf} from "./SiteNav";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Spinner} from "@/components/ui/spinner";
import {cn} from "@/lib/utils";

interface Props {
  sites: Site[];
  /** 작업 화면에 열려 있는 사이트 */
  current?: Site;
  onConnected: (site: Site, connection: Connection) => void;
  onRemoved: () => void;
  /** 저장하지 못하면 순서를 되돌리고 실패한다. */
  onReorder: (sites: Site[]) => Promise<void>;
}

type View = {kind: "list"} | {kind: "site"; site: Site} | {kind: "add"} | {kind: "reconnect"; site: Site};

const permissions: Array<[scope: string, label: string]> = [
  ["site_editor.read", "사이트 상태 보기"],
  ["site_editor.plan", "변경 미리보기"],
  ["site_editor.apply", "적용과 되돌리기"],
];

/** 이보다 많으면 찾기 칸을 보여 준다. */
const FEW_SITES = 5;

const Viewing = () => <Badge variant="outline" className="border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300">보는 중</Badge>;

/** 목록에서 한 단계 들어간 화면의 제목 줄 */
function Heading({title, back, onBack, children}: {title: ReactNode; back: string; onBack: () => void; children?: ReactNode}) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="icon-sm" className="-ml-2" aria-label={back} title={back} onClick={onBack}><ChevronLeftIcon /></Button>
      <h3 className="min-w-0 font-medium break-all">{title}</h3>
      {children}
    </div>
  );
}

/** 연결한 사이트를 모두 관리한다. 사이트나 권한이 늘어도 한 화면이 길어지지 않게 목록과 상세를 나눈다. */
export function SitePanel({sites, current, onConnected, onRemoved, onReorder}: Props) {
  const [view, setView] = useState<View>({kind: "list"});
  const toList = () => setView({kind: "list"});

  if (view.kind === "site") {
    return <SiteDetail site={view.site} viewing={view.site.id === current?.id} onBack={toList} onReconnect={() => setView({kind: "reconnect", site: view.site})}
      onRemoved={() => { toList(); onRemoved(); }} />;
  }
  if (view.kind === "list") return <SiteList sites={sites} current={current} onOpen={(site) => setView({kind: "site", site})} onAdd={() => setView({kind: "add"})} onReorder={onReorder} />;

  const site = view.kind === "reconnect" ? view.site : undefined;
  const leave = () => setView(site ? {kind: "site", site} : {kind: "list"});
  return (
    <>
      <Heading title={site ? "접속 정보 바꾸기" : "사이트 추가"} back={site ? "사이트 정보로" : "사이트 목록으로"} onBack={leave} />
      <ConnectForm origin={site?.origin} onCancel={leave} onConnected={(saved, connection) => { setView({kind: "site", site: saved}); onConnected(saved, connection); }} />
    </>
  );
}

/** 끌고 있는 줄. 놓을 때까지 목록은 그대로 두고 옮겨 보이기만 한다. */
interface Drag {
  from: number;
  to: number;
  /** 잡은 자리(목록 위쪽부터) */
  start: number;
  /** 줄과 줄 사이의 거리 */
  pitch: number;
  moved: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

interface ListProps extends Pick<Props, "sites" | "current" | "onReorder"> {
  onOpen: (site: Site) => void;
  onAdd: () => void;
}

function SiteList({sites, current, onOpen, onAdd, onReorder}: ListProps) {
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // 찾은 사이트만 보일 때는 옮길 자리를 알 수 없다.
  const sortable = sites.length > 1 && query.trim() === "";

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= sites.length) return;
    const next = [...sites];
    next.splice(to, 0, ...next.splice(from, 1));
    setError(null);
    onReorder(next).catch((reason) => setError(toAppError(reason)));
  }

  function grab(e: PointerEvent<HTMLElement>, from: number) {
    const [first, second] = list.current?.children ?? [];
    if (e.button !== 0 || !first || !second) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const top = first.getBoundingClientRect().top;
    setDrag({from, to: from, start: e.clientY - top, pitch: second.getBoundingClientRect().top - top, moved: 0});
  }

  function pull(e: PointerEvent<HTMLElement>) {
    if (!drag || !list.current) return;
    const {from, start, pitch} = drag;
    // 끄는 동안 목록이 스크롤될 수 있어 목록을 기준으로 잰다.
    const moved = clamp(e.clientY - list.current.getBoundingClientRect().top - start, -from * pitch, (sites.length - 1 - from) * pitch);
    setDrag({...drag, moved, to: from + Math.round(moved / pitch)});
    e.currentTarget.closest("li")?.scrollIntoView?.({block: "nearest"});
  }

  function drop() {
    if (!drag) return;
    setDrag(null);
    move(drag.from, drag.to);
  }

  function press(e: KeyboardEvent, from: number) {
    const step = {ArrowUp: -1, ArrowDown: 1}[e.key];
    if (!step || drag) return;
    e.preventDefault();
    move(from, from + step);
  }

  /** 끄는 줄은 포인터를 따라가고, 지나친 줄은 한 칸씩 비켜 준다. */
  function shift(index: number) {
    if (!drag) return undefined;
    const {from, to, pitch, moved} = drag;
    const y = index === from ? moved : index > from && index <= to ? -pitch : index < from && index >= to ? pitch : 0;
    return {transform: `translateY(${y}px)`};
  }

  const found = sites.filter((s) => s.origin.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-popover pb-1">
        {sites.length > FEW_SITES
          ? <Input type="search" aria-label="사이트 찾기" placeholder={`사이트 ${sites.length}개에서 찾기`} value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} className="min-w-0 flex-1" />
          : <p className="flex-1 text-sm text-muted-foreground">연결한 사이트 {sites.length}개</p>}
        <Button variant="outline" onClick={onAdd}><PlusIcon data-icon="inline-start" />사이트 추가</Button>
      </div>
      {error && <ErrorNotice error={error} />}
      {found.length > 0 ? (
        <ul ref={list} className="flex flex-col gap-0.5" aria-label="연결한 사이트">
          {found.map((site, index) => (
            <li key={site.id} style={shift(index)}
              className={cn("flex scroll-mt-12 items-center rounded-md", drag && (drag.from === index ? "relative z-1 bg-muted shadow-sm" : "transition-transform motion-reduce:transition-none"))}>
              {sortable && (
                <Button variant="ghost" size="icon-sm" className={cn("shrink-0 touch-none text-muted-foreground", drag ? "cursor-grabbing" : "cursor-grab")}
                  aria-label={`순서 바꾸기: ${hostOf(site)} (${index + 1}/${sites.length})`} title="끌거나 위아래 화살표 키로 순서를 바꿉니다"
                  onPointerDown={(e) => grab(e, index)} onPointerMove={pull} onPointerUp={drop} onPointerCancel={() => setDrag(null)} onKeyDown={(e) => press(e, index)}>
                  <GripVerticalIcon />
                </Button>
              )}
              <Button variant="ghost" className="min-w-0 flex-1 justify-start gap-2 px-2" title={site.origin} onClick={() => onOpen(site)}>
                <span className="min-w-0 truncate font-mono">{hostOf(site)}</span>
                {site.id === current?.id && <Viewing />}
                <ChevronRightIcon className="ml-auto text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      ) : sites.length > 0 && <p className="text-sm text-muted-foreground" role="status">찾는 사이트가 없습니다.</p>}
    </>
  );
}

function SiteDetail({site, viewing, onBack, onReconnect, onRemoved}: {site: Site; viewing: boolean; onBack: () => void; onReconnect: () => void; onRemoved: () => void}) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [checkError, setCheckError] = useState<AppError | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [confirming, setConfirming] = useState(false);

  // 다른 사이트로 옮긴 뒤 늦게 온 응답은 버린다.
  const check = useCallback(() => {
    let live = true;
    setConnection(null);
    setCheckError(null);
    checkSite(site.id).then((checked) => live && setConnection(checked), (reason) => live && setCheckError(toAppError(reason)));
    return () => { live = false; };
  }, [site.id]);
  useEffect(check, [check]);

  async function remove() {
    try {
      await removeSite(site.id);
      onRemoved();
    } catch (reason) {
      setConfirming(false);
      setError(toAppError(reason));
    }
  }

  return (
    <>
      <Heading title={<span className="font-mono">{site.origin}</span>} back="사이트 목록으로" onBack={onBack}>{viewing && <Viewing />}</Heading>
      {confirming ? (
        <div className="flex flex-col gap-3 rounded-md bg-muted p-3 text-sm">
          <p>
            이 PC에서 <strong className="font-mono break-all">{hostOf(site)}</strong> 연결과 저장된 비밀값을 지울까요? 사이트에 등록된 앱은 사이트 관리자에서 따로 끊어야 합니다.
            {viewing && " 지금 보는 사이트라서 적용하지 않은 미리보기와 대화도 사라집니다."}
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" className="border-destructive/30" onClick={() => void remove()}>지우기</Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>취소</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onReconnect}>접속 정보 바꾸기</Button>
          <Button variant="destructive" className="border-destructive/30" onClick={() => setConfirming(true)}>이 PC에서 지우기</Button>
        </div>
      )}
      {error && <ErrorNotice error={error} />}
      {checkError ? (
        <>
          <ErrorNotice error={checkError} />
          <Button variant="outline" className="self-start" onClick={check}>다시 확인</Button>
        </>
      ) : connection ? (
        <>
          {connection.mublo_version && <p className="flex justify-between text-sm">MUBLO 버전<span className="font-mono">{connection.mublo_version}</span></p>}
          <Permissions scopes={connection.scopes} />
        </>
      )
        : <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />연결을 확인하고 있습니다.</p>}
    </>
  );
}

function Permissions({scopes}: {scopes: string[]}) {
  const allowed = permissions.filter(([scope]) => scopes.includes(scope));
  return (
    <section className="flex flex-col gap-2 text-sm" aria-label="이 앱에 허용된 작업">
      <h4 className="flex justify-between text-muted-foreground">허용된 작업<span>{allowed.length}/{permissions.length}</span></h4>
      <ul className="flex flex-col gap-2">
        {permissions.map(([scope, label]) => {
          const on = scopes.includes(scope);
          return <li key={scope} className="flex items-center justify-between">{label}<Badge variant={on ? "default" : "secondary"}>{on ? "허용" : "허용 안 됨"}</Badge></li>;
        })}
      </ul>
    </section>
  );
}
