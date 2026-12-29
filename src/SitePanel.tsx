import {useState} from "react";
import {removeSite, toAppError, type AppError, type Connection, type Site} from "./api";
import {ErrorNotice} from "./ErrorNotice";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";

interface Props {
  site: Site;
  connection: Connection | null;
  onReconnect: () => void;
  onAdd: () => void;
  onRemoved: () => void;
}

const permissions: Array<[scope: string, label: string]> = [
  ["site_editor.read", "사이트 상태 보기"],
  ["site_editor.plan", "변경 미리보기"],
  ["site_editor.apply", "적용과 되돌리기"],
];

export function SitePanel({site, connection, onReconnect, onAdd, onRemoved}: Props) {
  const [error, setError] = useState<AppError | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function remove() {
    try {
      await removeSite(site.id);
      onRemoved();
    } catch (reason) {
      setConfirming(false);
      setError(toAppError(reason));
    }
  }

  return (
    <>
      <p className="font-medium break-all">{site.origin}</p>
      {connection && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="이 앱에 허용된 작업">
          {permissions.map(([scope, label]) => {
            const allowed = connection.scopes.includes(scope);
            return (
              <li key={scope} className="flex items-center justify-between">
                {label}<Badge variant={allowed ? "default" : "secondary"}>{allowed ? "허용" : "허용 안 됨"}</Badge>
              </li>
            );
          })}
        </ul>
      )}
      {error && <ErrorNotice error={error} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onReconnect}>접속 정보 바꾸기</Button>
        <Button variant="outline" onClick={onAdd}>다른 사이트 연결</Button>
      </div>
      {confirming ? (
        <div className="flex flex-col gap-3 rounded-md bg-muted p-3 text-sm">
          <p>이 PC에서 사이트와 저장된 비밀값을 지울까요? 사이트에 등록된 앱은 사이트 관리자에서 따로 끊어야 합니다.</p>
          <div className="flex gap-2">
            <Button variant="destructive" onClick={() => void remove()}>지우기</Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>취소</Button>
          </div>
        </div>
      ) : (
        <Button variant="destructive" className="self-start" onClick={() => setConfirming(true)}>이 PC에서 지우기</Button>
      )}
    </>
  );
}
