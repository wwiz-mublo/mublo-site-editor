import {useState, type FormEvent} from "react";
import {connectSite, toAppError, type AppError, type Connection, type Site} from "./api";
import {ErrorNotice} from "./ErrorNotice";
import {Button} from "@/components/ui/button";
import {Field, FieldDescription, FieldGroup, FieldLabel} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {Spinner} from "@/components/ui/spinner";

interface Props {
  /** 접속 정보만 바꿀 사이트의 주소. 없으면 주소부터 받는다. */
  origin?: string;
  onConnected: (site: Site, connection: Connection) => void;
  onCancel?: () => void;
}

export function ConnectForm({origin, onConnected, onCancel}: Props) {
  const [url, setUrl] = useState(origin ?? "");
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const {site, connection} = await connectSite(url, clientId, secret);
      onConnected(site, connection);
    } catch (reason) {
      setError(toAppError(reason));
      setBusy(false);
    }
  }

  return (
    <form className="w-full" onSubmit={submit}>
      <FieldGroup>
        <p className="text-sm text-muted-foreground">
          {origin && <><strong className="font-mono break-all">{origin}</strong>에 쓸 접속 정보입니다. </>}사이트 관리자의 <strong>플러그인 &gt; 앱 연결</strong>에서 앱을 등록하면 나오는 {origin ? "클라이언트 ID와 비밀값을" : "세 가지를"} 넣어 주세요.
        </p>
        {!origin && (
          <Field>
            <FieldLabel htmlFor="url">사이트 주소</FieldLabel>
            <Input id="url" className="font-mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" required autoFocus spellCheck={false} />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="client-id">클라이언트 ID</FieldLabel>
          <Input id="client-id" className="font-mono placeholder:font-sans" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="app_…" required autoFocus={Boolean(origin)} spellCheck={false} autoComplete="off" />
        </Field>
        <Field>
          <FieldLabel htmlFor="secret">비밀값</FieldLabel>
          <Input id="secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} required autoComplete="off" />
          <FieldDescription>비밀값은 이 PC의 Windows 자격 증명 관리자에 저장합니다.</FieldDescription>
        </Field>
        {error && <ErrorNotice error={error} />}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>{busy && <Spinner data-icon="inline-start" />}{busy ? "확인하는 중" : "연결하기"}</Button>
          {onCancel && <Button variant="outline" onClick={onCancel} disabled={busy}>취소</Button>}
        </div>
      </FieldGroup>
    </form>
  );
}
