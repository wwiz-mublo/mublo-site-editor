import {useEffect, useState, type ReactNode} from "react";
import {listSites, reorderSites, toAppError, type AppError, type Site} from "./api";
import {ConnectForm} from "./ConnectForm";
import {ErrorNotice} from "./ErrorNotice";
import {Brand, WindowControls} from "./TitleBar";
import {useUpdate} from "./UpdatePanel";
import {Workspace} from "./Workspace";

/** 마지막에 보던 사이트. 다음에 켤 때 연다. */
const SITE_KEY = "app.site";

/** 사이트를 열기 전의 화면 */
function Plain({children}: {children: ReactNode}) {
  return (
    <div className="grid h-screen grid-rows-[auto_minmax(0,1fr)] gap-2 p-2">
      <header className="grid grid-cols-2"><Brand /><WindowControls /></header>
      <main className="grid place-items-center overflow-y-auto">{children}</main>
    </div>
  );
}

export function App() {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [current, setCurrent] = useState(() => localStorage.getItem(SITE_KEY) ?? undefined);
  const [error, setError] = useState<AppError | null>(null);
  const update = useUpdate();

  /** 목록을 새로 읽는다. `id` 가 없으면 보던 사이트를 그대로 두고, 그 사이트도 없으면 첫 사이트를 연다. */
  async function load(id?: string) {
    try {
      const loaded = await listSites();
      setSites(loaded);
      setCurrent((now) => (loaded.find((s) => s.id === (id ?? now)) ?? loaded[0])?.id);
    } catch (reason) {
      setError(toAppError(reason));
    }
  }
  useEffect(() => { void load(); }, []);

  /** 화면부터 바꾸고 저장한다. 저장하지 못하면 저장된 순서로 되돌린다. */
  async function reorder(next: Site[]) {
    setSites(next);
    try {
      await reorderSites(next.map((s) => s.id));
    } catch (reason) {
      await load();
      throw reason;
    }
  }
  useEffect(() => { if (current) localStorage.setItem(SITE_KEY, current); }, [current]);

  if (error) return <Plain><ErrorNotice error={error} /></Plain>;
  if (!sites) return null;

  const site = sites.find((s) => s.id === current);
  if (site) {
    return (
      <Workspace key={site.id} site={site} sites={sites} update={update} onSelectSite={setCurrent} onSitesChanged={() => void load()} onReorderSites={reorder} />
    );
  }
  return (
    <Plain>
      <section className="island flex w-full max-w-md flex-col gap-2 p-6">
        <h1 className="text-lg font-semibold">사이트 연결</h1>
        <ConnectForm onConnected={(connected) => void load(connected.id)} />
      </section>
    </Plain>
  );
}
