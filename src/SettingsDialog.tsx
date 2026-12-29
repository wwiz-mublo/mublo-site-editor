import type {ReactNode} from "react";
import {DownloadIcon, GlobeIcon, SlidersHorizontalIcon, SparklesIcon, XIcon} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Dialog, DialogClose, DialogContent, DialogTitle} from "@/components/ui/dialog";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";

const menus = [
  {id: "general", label: "일반", icon: SlidersHorizontalIcon},
  {id: "ai", label: "AI", icon: SparklesIcon},
  {id: "site", label: "사이트 연결", icon: GlobeIcon},
  {id: "update", label: "업데이트", icon: DownloadIcon},
] as const;
export type SettingsMenu = (typeof menus)[number]["id"];

interface Props {
  /** 보고 있는 메뉴. 없으면 닫혀 있다. */
  menu: SettingsMenu | null;
  onMenu: (menu: SettingsMenu | null) => void;
  updatable: boolean;
  panels: Record<SettingsMenu, ReactNode>;
}

export const UpdateDot = () => <span role="img" aria-label="업데이트 있음" className="size-2 shrink-0 rounded-full bg-red-500" />;

/** 여는 동안에는 사이트 화면을 숨겨야 한다. 사이트 화면이 앱 화면 위에 따로 그려져 이 창을 가린다. */
export function SettingsDialog({menu, onMenu, updatable, panels}: Props) {
  return (
    <Dialog open={menu !== null} onOpenChange={(open) => !open && onMenu(null)}>
      <DialogContent showCloseButton={false} className="h-[min(34rem,calc(100vh-4rem))] overflow-hidden p-0 sm:max-w-3xl">
        <Tabs orientation="vertical" className="min-h-0 gap-0" value={menu} onValueChange={(next) => onMenu(next as SettingsMenu)}>
          <div className="flex w-44 shrink-0 flex-col gap-2 border-r bg-muted/50 p-2">
            <DialogTitle className="flex h-8 items-center px-2.5 text-sm">설정</DialogTitle>
            <TabsList className="w-full gap-0.5 bg-transparent p-0">
              {menus.map(({id, label, icon: Icon}) => (
                <TabsTrigger key={id} value={id} className="h-8 flex-none gap-2 px-2.5 shadow-none! data-active:bg-muted dark:data-active:border-transparent dark:data-active:bg-muted">
                  <Icon />{label}{id === "update" && updatable && <span className="ml-auto flex"><UpdateDot /></span>}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {menus.map(({id, label}) => (
            <TabsContent key={id} value={id} className="flex min-h-0 min-w-0 flex-col">
              <h2 className="flex h-12 shrink-0 items-center px-5 text-base font-medium">{label}</h2>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">{panels[id]}</div>
            </TabsContent>
          ))}
        </Tabs>
        <DialogClose render={<Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" aria-label="설정 닫기" title="닫기" />}><XIcon /></DialogClose>
      </DialogContent>
    </Dialog>
  );
}
