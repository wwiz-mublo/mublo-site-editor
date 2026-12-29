import {useCallback, useEffect, useState} from "react";
import {listChangeSets, restoreChangeSet, toAppError, type AppError, type ChangeSet} from "./api";
import {ErrorNotice} from "./ErrorNotice";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemTitle} from "@/components/ui/item";
import {Spinner} from "@/components/ui/spinner";

interface Props {
  siteId: string;
  canRestore: boolean;
  onRestored: (changeSetId: string) => void;
}

export function HistoryPanel({siteId, canRestore, onRestored}: Props) {
  const [items, setItems] = useState<ChangeSet[] | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => listChangeSets(siteId).then(
    // 이어서 고치는 동안의 미리보기도 서버에 하나씩 남는다. 사이트를 실제로 바꾼 것만 보인다.
    (result) => setItems(result.change_sets.filter((item) => item.status === "applied" || item.status === "restored")),
    (reason) => setError(toAppError(reason)),
  ), [siteId]);
  useEffect(() => { void load(); }, [load]);

  async function restore(id: string) {
    setBusy(true);
    setError(null);
    try {
      await restoreChangeSet(siteId, id);
      onRestored(id);
    } catch (reason) {
      setError(toAppError(reason));
    }
    await load();
    setConfirming(null);
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-3 px-3 pb-3">
      {error && <ErrorNotice error={error} />}
      {!items && !error && <Spinner aria-label="기록을 읽는 중" />}
      {items?.length === 0 && <p className="text-sm text-muted-foreground">아직 이 사이트에 적용한 변경이 없습니다.</p>}
      <ItemGroup className="gap-2">
        {items?.map((item) => (
          <Item key={item.change_set_id} role="listitem" variant="outline">
            <ItemContent>
              <ItemTitle className="line-clamp-2">{item.summary}</ItemTitle>
              <ItemDescription>{(item.applied_at ?? item.created_at).slice(0, 16)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Badge variant={item.status === "applied" ? "default" : "secondary"}>{item.status === "applied" ? "적용됨" : "되돌림"}</Badge>
            </ItemActions>
            {item.status === "applied" && canRestore && (
              <ItemFooter className="justify-start">
                {confirming === item.change_set_id ? (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => void restore(item.change_set_id)}>{busy && <Spinner data-icon="inline-start" />}적용 전으로 되돌리기</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(null)}>취소</Button>
                  </>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(item.change_set_id)}>되돌리기</Button>
                )}
              </ItemFooter>
            )}
          </Item>
        ))}
      </ItemGroup>
    </div>
  );
}
