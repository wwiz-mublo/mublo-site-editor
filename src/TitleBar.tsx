import {MinusIcon, SquareIcon, XIcon} from "lucide-react";
import {getCurrentWindow} from "@tauri-apps/api/window";
import logo from "./assets/logo.png";
import {Button} from "@/components/ui/button";

/**
 * Windows 제목 표시줄 대신 쓰는 맨 윗줄의 양 끝.
 * data-tauri-drag-region 은 그 요소의 빈 곳에만 먹으므로 자리마다 붙인다.
 */
export function Brand() {
  return (
    <div data-tauri-drag-region className="group flex h-8 min-w-0 items-center gap-2 pl-1">
      <img src={logo} alt="" className="pointer-events-none size-5" />
      <span className="pointer-events-none truncate text-xs text-muted-foreground/60 transition-colors group-hover:text-foreground">MUBLO 사이트 에디터</span>
    </div>
  );
}

export function WindowControls() {
  return (
    <div data-tauri-drag-region className="flex h-8 items-center justify-end gap-1">
      <Button variant="ghost" size="icon-sm" className="hover:bg-foreground/10" aria-label="최소화" title="최소화" onClick={() => void getCurrentWindow().minimize()}><MinusIcon /></Button>
      <Button variant="ghost" size="icon-sm" className="hover:bg-foreground/10" aria-label="창 크기 전환" title="최대화 또는 이전 크기" onClick={() => void getCurrentWindow().toggleMaximize()}><SquareIcon className="size-3.5" /></Button>
      <Button variant="ghost" size="icon-sm" className="hover:bg-destructive hover:text-white" aria-label="앱 닫기" title="닫기" onClick={() => void getCurrentWindow().close()}><XIcon /></Button>
    </div>
  );
}
