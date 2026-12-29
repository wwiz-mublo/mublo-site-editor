import {useEffect, useState, type ReactNode} from "react";
import {listSites, toAppError, type AppError, type Site} from "./api";
import {ConnectForm} from "./ConnectForm";
import {ErrorNotice} from "./ErrorNotice";
import {Brand, WindowControls} from "./TitleBar";
import {useUpdate} from "./UpdatePanel";
import {Workspace} from "./Workspace";

type View = {kind: "site"; id: string} | {kind: "connect"; origin?: string};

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
  const [view, setView] = useState<View>({kind: "connect"});
  const [error, setError] = useState<AppError | null>(null);
  const update = useUpdate();

  async function show(id?: string) {
    try {
      const loaded = await listSites();
      const site = loaded.find((s) => s.id === id) ?? loaded[0];
      setSites(loaded);
      setView(site ? {kind: "site", id: site.id} : {kind: "connect"});
    } catch (reason) {
      setError(toAppError(reason));
    }
  }
  useEffect(() => { void show(); }, []);

  if (error) return <Plain><ErrorNotice error={error} /></Plain>;
  if (!sites) return null;

  const site = view.kind === "site" ? sites.find((s) => s.id === view.id) : undefined;
  if (site) {
    return (
      <Workspace key={site.id} site={site} sites={sites} update={update} onSelectSite={(id) => setView({kind: "site", id})}
        onReconnect={() => setView({kind: "connect", origin: site.origin})} onAdd={() => setView({kind: "connect"})} onRemoved={() => void show()} />
    );
  }
  const origin = view.kind === "connect" ? view.origin : undefined;
  return (
    <Plain>
      <ConnectForm key={origin} origin={origin} onConnected={(connected) => void show(connected.id)} onCancel={sites.length > 0 ? () => void show() : undefined} />
    </Plain>
  );
}
