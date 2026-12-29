import {useState} from "react";
import {SidePanel} from "./SidePanel";
import type {TextField} from "./texts";
import {Button} from "@/components/ui/button";
import {Field, FieldGroup, FieldLabel} from "@/components/ui/field";
import {Textarea} from "@/components/ui/textarea";

interface Props {
  title: string;
  texts: TextField[];
  /** 고칠 수 없는 블록이면 false */
  allowed: boolean;
  onSave: (edits: Record<string, string>) => void;
  onClose: () => void;
}

/** 고른 블록의 글을 AI 없이 고친다. */
export function TextPanel({title, texts, allowed, onSave, onClose}: Props) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const changed = texts.some(({key, text}) => (edits[key] ?? text).trim() !== text);
  return (
    <SidePanel title="글 고치기" onClose={onClose}>
      <p className="truncate text-sm font-medium">{title}</p>
      {allowed ? (
        <>
          <FieldGroup className="gap-3">
            {texts.map(({key, label, text}) => (
              <Field key={key} className="gap-1">
                <FieldLabel htmlFor={`text-${key}`} className="text-xs text-muted-foreground">{label}</FieldLabel>
                <Textarea id={`text-${key}`} rows={1} className="min-h-0" value={edits[key] ?? text} onChange={(e) => setEdits({...edits, [key]: e.target.value})} />
              </Field>
            ))}
          </FieldGroup>
          <Button className="sticky bottom-0 shrink-0" disabled={!changed} onClick={() => onSave(edits)}>미리보기</Button>
        </>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">이 블록에는 여기서 저장하면 지워질 수 있는 코드나 외부 링크가 있습니다. 글은 사이트 관리자에서 고치거나, 대화에서 AI에 요청해 주세요.</p>
      )}
    </SidePanel>
  );
}
