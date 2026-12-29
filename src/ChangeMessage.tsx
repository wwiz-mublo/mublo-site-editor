import {useEffect, useState} from "react";
import {ErrorNotice} from "./ErrorNotice";
import type {Change} from "./useChanges";
import {Bubble, BubbleContent} from "@/components/ui/bubble";
import {Button} from "@/components/ui/button";
import {Message, MessageContent} from "@/components/ui/message";
import {Spinner} from "@/components/ui/spinner";
import {cn} from "@/lib/utils";

interface Props {
  change: Change;
  /** 다른 변경을 처리하는 중이면 지난 변경의 버튼을 막는다. */
  busy: boolean;
  onStop: () => void;
  onPreviewAgain: () => void;
  onRestore: () => void;
}

const texts: Record<Change["status"], string> = {
  thinking: "AI가 변경안을 만들고 있습니다.",
  answered: "",
  checking: "AI가 미리보기 화면을 확인하고 있습니다.",
  preparing: "미리보기를 준비하고 있습니다.",
  previewed: "화면에서 바뀐 모습을 확인해 주세요. 아직 사이트에는 적용하지 않았고, 이어서 더 고칠 수 있습니다.",
  applying: "사이트에 적용하고 있습니다.",
  applied: "사이트에 적용했습니다.",
  restoring: "되돌리고 있습니다.",
  restored: "적용하기 전으로 되돌렸습니다.",
  replaced: "다음 요청에서 이어 고쳤습니다.",
  cancelled: "적용하지 않고 닫았습니다.",
  expired: "미리보기 시간이 지나 운영 화면으로 돌아왔습니다. 적용하려면 다시 확인해 주세요.",
  failed: "처리하지 못했습니다. 사이트는 그대로입니다.",
};
const working: Array<Change["status"]> = ["preparing", "thinking", "checking", "applying", "restoring"];

/** 오래 걸리는 동안 멈춘 것이 아님을 보여 준다. */
function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="text-muted-foreground tabular-nums" aria-hidden>{seconds}초</span>;
}

export function ChangeMessage({change, busy, onStop, onPreviewAgain, onRestore}: Props) {
  const {status} = change;
  return (
    <div className="flex flex-col gap-3">
      <Message align="end">
        <MessageContent>
          {change.images && change.images.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2">
              {change.images.map((image, i) => <img key={i} src={image.view} alt={`첨부한 그림 ${i + 1}`} className="max-h-32 max-w-full rounded-md border bg-white object-contain" />)}
            </div>
          )}
          <Bubble variant="secondary"><BubbleContent className="whitespace-pre-wrap">{change.request}</BubbleContent></Bubble>
        </MessageContent>
      </Message>
      <Message>
        <MessageContent>
          {change.reply && <p className="leading-relaxed whitespace-pre-wrap">{change.reply}</p>}
          {change.notes && change.notes.length > 0 && (
            <ul className="flex list-disc flex-col gap-1 pl-4 leading-relaxed" aria-label="바뀌는 것">{change.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
          )}
          {change.checks?.map((text, i) => <p key={i} className="leading-relaxed whitespace-pre-wrap">{text}</p>)}
          {texts[status] && (
            <p className={cn("flex items-center gap-2 leading-relaxed", change.reply && "text-muted-foreground")} role="status">
              {working.includes(status) && <Spinner />}
              {texts[status]}
              {(status === "thinking" || status === "checking") && <Elapsed key={status} />}
            </p>
          )}
          {status === "thinking" && <Button variant="outline" className="self-start" onClick={onStop}>중단</Button>}
          {status === "checking" && <Button variant="outline" className="self-start" onClick={onStop}>확인 건너뛰기</Button>}
          {change.warnings.length > 0 && (
            <ul className="list-disc pl-4 text-muted-foreground">{change.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
          {change.error && <ErrorNotice error={change.error} />}
          {status === "expired" && <Button variant="outline" className="self-start" disabled={busy} onClick={onPreviewAgain}>다시 미리보기</Button>}
          {status === "applied" && <Button variant="outline" className="self-start" disabled={busy} onClick={onRestore}>되돌리기</Button>}
        </MessageContent>
      </Message>
    </div>
  );
}
