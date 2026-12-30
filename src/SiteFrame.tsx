import {useEffect, useRef, useState, type ReactNode} from "react";
import {MonitorIcon, MousePointerClickIcon, RotateCwIcon, SmartphoneIcon, TabletIcon} from "lucide-react";
import {placeSiteView, reloadSiteView} from "./api";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Spinner} from "@/components/ui/spinner";
import {Toggle} from "@/components/ui/toggle";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";

/** 기기마다 사이트가 느끼는 화면 너비. 자리가 좁으면 축소해서 이 너비를 지킨다. */
const devices = [
  {id: "pc", label: "PC", width: 1280, icon: MonitorIcon},
  {id: "tablet", label: "태블릿", width: 768, icon: TabletIcon},
  {id: "mobile", label: "모바일", width: 390, icon: SmartphoneIcon},
] as const;
type Device = (typeof devices)[number]["id"];

interface Props {
  /** 이 사이트의 화면이 열렸는지. 아니면 다른 사이트의 화면이 남아 있을 수 있어 숨긴다. */
  visible: boolean;
  /** 숨겼던 화면이 다시 보일 때 */
  onShown: () => void;
  loading: boolean;
  /** 미리보기 중일 때만 있다. before 는 변경 전(운영 화면)을 보고 있다는 뜻이다. */
  preview?: {before: boolean; onChange: (before: boolean) => void};
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
  canPick: boolean;
  /** 연결한 사이트가 없을 때 사이트 자리에 놓을 것 */
  children?: ReactNode;
}

/**
 * 사이트 웹뷰가 놓일 자리. 웹뷰는 앱 화면 위에 따로 그려지므로
 * 이 자리 위로 목록이나 대화상자를 띄우면 가려진다. 그런 것은 양옆 구획에 둔다.
 */
export function SiteFrame({visible, onShown, loading, preview, picking, onPickingChange, canPick, children}: Props) {
  const slot = useRef<HTMLDivElement>(null);
  const shown = useRef(onShown);
  shown.current = onShown;
  const [device, setDevice] = useState<Device>("pc");
  const target = devices.find((d) => d.id === device)!.width;

  useEffect(() => {
    if (!visible) return void placeSiteView(null);
    const element = slot.current!;
    let live = true;
    const place = () => {
      const rect = element.getBoundingClientRect();
      const island = element.parentElement!;
      // 구획을 꽉 채울 때만 구획의 둥근 모서리에 맞춰 자른다.
      const radius = rect.width < island.clientWidth ? 0 : parseFloat(getComputedStyle(island).borderRadius) || 0;
      const placed = placeSiteView({x: rect.x, y: rect.y, width: rect.width, height: rect.height, zoom: Math.min(1, rect.width / target), radius});
      // 자리를 잡지 못해도 기다리는 쪽을 막지 않는다. 찍을 때 오류가 난다.
      void placed.catch(() => {}).then(() => { if (live) shown.current(); });
    };
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    return () => { live = false; observer.disconnect(); window.removeEventListener("resize", place); };
  }, [target, visible]);
  useEffect(() => () => void placeSiteView(null), []);

  return (
    <>
      <div data-tauri-drag-region className="col-start-2 row-start-1 flex h-8 items-center gap-2" role="toolbar" aria-label="사이트 화면 도구">
        {preview ? (
          <ToggleGroup aria-label="변경 전후" variant="outline" size="sm" spacing={0} value={[preview.before ? "before" : "after"]}
            onValueChange={([value]) => value && preview.onChange(value === "before")}>
            <ToggleGroupItem value="before">변경 전</ToggleGroupItem>
            <ToggleGroupItem value="after">변경 후</ToggleGroupItem>
          </ToggleGroup>
        ) : !children && (
          <Badge variant="secondary">운영 화면</Badge>
        )}
        {loading && <Spinner aria-label="화면을 여는 중" className="text-muted-foreground" />}
        <div data-tauri-drag-region className="ml-auto flex items-center gap-2">
          <Toggle size="sm" variant="outline" pressed={picking} onPressedChange={onPickingChange} disabled={!canPick} title="켜면 화면에서 누른 블록을 고릅니다. 끄면 링크가 열립니다.">
            <MousePointerClickIcon data-icon="inline-start" />
            블록 고르기
          </Toggle>
          <ToggleGroup aria-label="기기" disabled={Boolean(children)} variant="outline" size="sm" spacing={0} value={[device]} onValueChange={([value]) => value && setDevice(value as Device)}>
            {devices.map(({id, label, icon: Icon}) => (
              <ToggleGroupItem key={id} value={id} aria-label={label} title={label}><Icon /></ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button variant="ghost" size="icon-sm" aria-label="새로고침" title="새로고침" disabled={Boolean(children)} onClick={() => void reloadSiteView()}><RotateCwIcon /></Button>
        </div>
      </div>
      <section className="island dots col-start-2 row-start-2 overflow-hidden" aria-label="사이트 화면">
        {children
          ? <div className="flex h-full overflow-y-auto p-4">{children}</div>
          : <div ref={slot} className="mx-auto h-full max-w-full bg-card ring-1 ring-border" style={{width: device === "pc" ? "100%" : target}} />}
      </section>
    </>
  );
}
