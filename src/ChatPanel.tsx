import {ArrowDownIcon, ArrowUpIcon, CopyIcon, EyeOffIcon, MessageSquarePlusIcon, PencilIcon, Trash2Icon, XIcon} from "lucide-react";
import {ChangeMessage} from "./ChangeMessage";
import {Composer, type AiState} from "./Composer";
import type {Picture} from "./image";
import type {BlockAction, Row} from "./snapshot";
import {rowLabel} from "./snapshot";
import type {useChanges} from "./useChanges";
import {Button} from "@/components/ui/button";
import {Empty, EmptyDescription, EmptyHeader, EmptyTitle} from "@/components/ui/empty";
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport,
} from "@/components/ui/message-scroller";

interface Props {
  changes: ReturnType<typeof useChanges>;
  canApply: boolean;
  selected?: Row;
  onDeselect: () => void;
  can: (row: Row, action: BlockAction) => boolean;
  onAction: (row: Row, action: BlockAction) => void;
  /** 고른 블록에 고칠 글이 있으면 글 고치기를 연다. */
  onEditText?: () => void;
  /** 받아들였으면 true. 아니면 적은 글을 돌려준다. */
  onAsk: (request: string, images: Picture[]) => Promise<boolean>;
  onStop: () => void;
  ai: AiState;
  onOpenAi: () => void;
  onRetryAi: () => void;
  hiddenCount: number;
  onShowHidden: () => void;
}

const actions: Array<{action: BlockAction; label: string; icon: typeof ArrowUpIcon}> = [
  {action: "up", label: "위로", icon: ArrowUpIcon},
  {action: "down", label: "아래로", icon: ArrowDownIcon},
  {action: "duplicate", label: "복제", icon: CopyIcon},
  {action: "hide", label: "숨기기", icon: EyeOffIcon},
  {action: "remove", label: "삭제", icon: Trash2Icon},
];

export function ChatPanel({changes, canApply, selected, onDeselect, can, onAction, onEditText, onAsk, onStop, ai, onOpenAi, onRetryAi, hiddenCount, onShowHidden}: Props) {
  const {preview, working} = changes;
  return (
    <section className="flex h-full flex-col" aria-label="편집 대화">
      <div className="min-h-0 flex-1">
        {changes.changes.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyTitle>어디를 바꿀까요?</EmptyTitle>
              <EmptyDescription>바꾸고 싶은 것을 적거나 화면에서 블록을 누르세요. 바뀐 모습을 먼저 보고, 적용은 직접 누릅니다.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <MessageScrollerProvider>
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent className="p-4">
                  {changes.changes.map((change) => (
                    <MessageScrollerItem key={change.key} messageId={String(change.key)} scrollAnchor>
                      <ChangeMessage change={change} busy={Boolean(changes.current)} onStop={onStop}
                        onPreviewAgain={() => void changes.previewAgain(change)} onRestore={() => void changes.restore(change)} />
                    </MessageScrollerItem>
                  ))}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton aria-label="맨 아래로" />
            </MessageScroller>
          </MessageScrollerProvider>
        )}
      </div>

      <div className="flex flex-col gap-2 p-3">
        <div className="flex justify-between empty:hidden">
          {hiddenCount > 0 && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onShowHidden}>
              <EyeOffIcon data-icon="inline-start" />숨긴 블록 {hiddenCount}개
            </Button>
          )}
          {changes.changes.length > 0 && (
            <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={Boolean(changes.current)} onClick={changes.clear}
              title="앞 대화를 잊고 새로 시작합니다. 적용한 변경은 기록에서 되돌릴 수 있습니다.">
              <MessageSquarePlusIcon data-icon="inline-start" />새 대화
            </Button>
          )}
        </div>
        {preview && (
          <div className="flex flex-col gap-2 rounded-md bg-muted p-2" role="group" aria-label="미리보기 중인 변경">
            <div className="flex items-center gap-2 pl-1 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">미리보기 중</span>
              <Button variant="outline" size="sm" disabled={Boolean(working)} onClick={() => changes.cancel(preview)}>취소</Button>
              <Button size="sm" disabled={!canApply || Boolean(working)} onClick={() => void changes.apply(preview)}>사이트에 적용</Button>
            </div>
            {!canApply && <p className="px-1 text-sm text-muted-foreground">이 앱은 미리보기까지만 허용되어 있습니다. 적용하려면 사이트 관리자의 플러그인 &gt; 앱 연결에서 권한을 바꾸고 앱을 다시 시작해 주세요.</p>}
          </div>
        )}
        {selected && (
          <div className="flex flex-col gap-2 rounded-md bg-muted p-2" role="group" aria-label="고른 블록">
            <div className="flex items-center gap-2 pl-1 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{rowLabel(selected)}</span>
              <Button variant="ghost" size="icon-xs" aria-label="고르기 취소" title="고르기 취소" onClick={onDeselect}><XIcon /></Button>
            </div>
            {selected.has_include ? (
              <p className="px-1 text-sm text-muted-foreground">사이트 파일을 불러오는 블록이라 앱에서 고칠 수 없습니다.</p>
            ) : (
              <div className="grid grid-cols-5 gap-1">
                {actions.map(({action, label, icon: Icon}) => (
                  <Button key={action} variant="outline" className="h-auto flex-col gap-1 px-0 py-1.5 text-xs" disabled={Boolean(changes.current) || !can(selected, action)} onClick={() => onAction(selected, action)}>
                    <Icon />{label}
                  </Button>
                ))}
                {onEditText && <Button variant="outline" size="sm" className="col-span-5" onClick={onEditText}><PencilIcon data-icon="inline-start" />글 고치기</Button>}
              </div>
            )}
          </div>
        )}
        <Composer ai={ai} busy={Boolean(working)} following={Boolean(preview)} onAsk={onAsk} onOpenAi={onOpenAi} onRetryAi={onRetryAi} />
      </div>
    </section>
  );
}
