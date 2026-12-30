import {SettingsIcon} from "lucide-react";
import {version} from "../package.json";
import type {Site} from "./api";
import {UpdateDot} from "./SettingsDialog";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {cn} from "@/lib/utils";

interface Props {
  /** 없으면 연결한 사이트가 없는 것이다. */
  site?: Site;
  sites: Site[];
  onSelectSite: (id: string) => void;
  pages: Array<{label: string; path: string}>;
  path: string;
  /** 아직 연결되지 않았으면 화면을 고를 수 없다. */
  ready: boolean;
  onOpenPage: (path: string) => void;
  updatable: boolean;
  /** AI 가 사이트 화면을 찍는 동안에는 화면을 숨기는 설정 창을 열지 않는다. */
  shooting: boolean;
  onOpenSettings: () => void;
}

export const hostOf = (site: Site) => site.origin.replace(/^https?:\/\//, "");

/** 사이트와 화면을 고르고 설정을 여는 좁은 구획. 목록은 사이트 화면에 가려지지 않게 이 폭 안에서만 편다. */
export function SiteNav({site, sites, onSelectSite, pages, path, ready, onOpenPage, updatable, shooting, onOpenSettings}: Props) {
  return (
    <aside className="island flex flex-col gap-2 p-2" aria-label="사이트와 화면">
      <Select items={sites.map((s) => ({value: s.id, label: hostOf(s)}))} value={site?.id ?? null} disabled={!site} onValueChange={(next) => next !== null && onSelectSite(next)}>
        <SelectTrigger aria-label="사이트" title={site && hostOf(site)} className="w-full min-w-0 border-transparent bg-muted"><SelectValue placeholder="사이트 없음" className={cn("min-w-0 truncate text-xs", site && "font-mono")} /></SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start">
          <SelectGroup>{sites.map((s) => <SelectItem key={s.id} className="font-mono text-xs" value={s.id} title={hostOf(s)}>{hostOf(s)}</SelectItem>)}</SelectGroup>
        </SelectContent>
      </Select>
      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="화면">
        {pages.map((page) => (
          <Button key={page.path} variant={page.path === path ? "secondary" : "ghost"} size="sm" className="w-full shrink-0 justify-start"
            aria-current={page.path === path ? "page" : undefined} title={page.label} disabled={!ready} onClick={() => onOpenPage(page.path)}>
            <span className="truncate">{page.label}</span>
          </Button>
        ))}
      </nav>
      <Button variant="ghost" size="sm" className="justify-start" disabled={shooting} onClick={onOpenSettings}>
        <SettingsIcon data-icon="inline-start" className="size-4.5" />설정
        <Badge variant="outline" className="ml-auto gap-1.5 bg-muted font-mono font-normal text-muted-foreground">{version}{updatable && <UpdateDot />}</Badge>
      </Button>
    </aside>
  );
}
