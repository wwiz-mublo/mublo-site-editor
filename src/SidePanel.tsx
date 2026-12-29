import type {ReactNode} from "react";
import {ArrowLeftIcon} from "lucide-react";
import {Button} from "@/components/ui/button";

/** 대화 자리에 대신 여는 구획(숨긴 블록, 글 고치기). */
export function SidePanel({title, onClose, children}: {title: string; onClose: () => void; children: ReactNode}) {
  return (
    <section className="island flex flex-col" aria-label={title}>
      <header className="flex items-center gap-1 p-2">
        <Button variant="ghost" size="icon-sm" aria-label="대화로 돌아가기" title="대화로 돌아가기" onClick={onClose}><ArrowLeftIcon /></Button>
        <h1 className="text-sm font-medium">{title}</h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">{children}</div>
    </section>
  );
}
