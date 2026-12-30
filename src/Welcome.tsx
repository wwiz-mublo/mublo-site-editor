import {useEffect, useState} from "react";
import {aiCancel, type Site} from "./api";
import {AiPanel} from "./AiPanel";
import {Composer} from "./Composer";
import {ConnectForm} from "./ConnectForm";
import {GeneralPanel} from "./GeneralPanel";
import {SettingsDialog, type SettingsMenu} from "./SettingsDialog";
import {SiteFrame} from "./SiteFrame";
import {SiteNav} from "./SiteNav";
import {SitePanel} from "./SitePanel";
import {Brand, WindowControls} from "./TitleBar";
import {UpdatePanel, type Update} from "./UpdatePanel";
import {useAccount} from "./useAccount";
import {useAiOptions} from "./useAiOptions";
import {Empty, EmptyDescription, EmptyHeader, EmptyTitle} from "@/components/ui/empty";
import {Tabs, TabsList, TabsTrigger} from "@/components/ui/tabs";

const nothing = () => {};

/** 연결한 사이트가 없을 때의 화면. 앱의 생김새를 먼저 보이고, 사이트가 놓일 자리에서 연결하게 한다. */
export function Welcome({update, onConnected}: {update: Update; onConnected: (site: Site) => void}) {
  const state = useAccount();
  const options = useAiOptions();
  const [settings, setSettings] = useState<SettingsMenu | null>(null);
  useEffect(() => () => void aiCancel(), []);

  const {account, loadError} = state;
  const ai = loadError ? "failed" : !account ? "checking" : account.signed_in ? "noSite" : "signedOut";
  return (
    <div className="grid h-screen grid-cols-[11rem_minmax(0,1fr)_22.5rem] grid-rows-[auto_minmax(0,1fr)] gap-2 p-2">
      <Brand />
      <div className="col-start-1 row-start-2 grid min-h-0">
        <SiteNav sites={[]} onSelectSite={nothing} pages={[{label: "메인 화면", path: "/"}]} path="" ready={false} onOpenPage={nothing}
          updatable={Boolean(update.found)} shooting={false} onOpenSettings={() => setSettings(update.found ? "update" : "general")} />
      </div>

      <SiteFrame visible={false} onShown={nothing} loading={false} picking={false} onPickingChange={nothing} canPick={false}>
        <section className="m-auto flex w-full max-w-md flex-col gap-2 rounded-lg border bg-card p-6">
          <h1 className="text-lg font-semibold">사이트 연결</h1>
          <ConnectForm onConnected={onConnected} />
        </section>
      </SiteFrame>

      <WindowControls />
      <div className="col-start-3 row-start-2 grid min-h-0">
        <Tabs className="island gap-0" value="chat">
          <TabsList className="m-2 w-auto self-stretch">
            <TabsTrigger value="chat">대화</TabsTrigger>
            <TabsTrigger value="history" disabled>기록</TabsTrigger>
          </TabsList>
          <section className="flex min-h-0 flex-1 flex-col" aria-label="편집 대화">
            <Empty>
              <EmptyHeader>
                <EmptyTitle>여기에서 채팅으로 고칩니다</EmptyTitle>
                <EmptyDescription>사이트를 연결하면 바꾸고 싶은 것을 적거나 가운데 화면에서 블록을 눌러 고칠 수 있습니다. 바뀐 모습을 먼저 보고, 적용은 직접 누릅니다.</EmptyDescription>
              </EmptyHeader>
            </Empty>
            <div className="p-3">
              <Composer ai={ai} busy={false} following={false} onAsk={async () => false} onOpenAi={() => setSettings("ai")} onRetryAi={state.load} />
            </div>
          </section>
        </Tabs>
      </div>

      <SettingsDialog menu={settings} onMenu={setSettings} updatable={Boolean(update.found)} panels={{
        general: <GeneralPanel />,
        ai: <AiPanel state={state} busy={false} {...options} />,
        site: <SitePanel sites={[]} onConnected={onConnected} onRemoved={nothing} onReorder={async () => {}} />,
        update: <UpdatePanel update={update} />,
      }} />
    </div>
  );
}
