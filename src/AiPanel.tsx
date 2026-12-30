import {aiCancel, aiUsage} from "./api";
import {ErrorNotice} from "./ErrorNotice";
import type {AccountState} from "./useAccount";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Field, FieldContent, FieldDescription, FieldLabel} from "@/components/ui/field";
import {Spinner} from "@/components/ui/spinner";
import {Switch} from "@/components/ui/switch";

interface Props {
  state: AccountState;
  retry: boolean;
  onRetryChange: (retry: boolean) => void;
  review: boolean;
  onReviewChange: (review: boolean) => void;
  /** 요청을 처리하는 중에는 로그아웃하지 못하게 한다. */
  busy: boolean;
}

export function AiPanel({state, retry, onRetryChange, review, onReviewChange, busy}: Props) {
  const {account, loadError, error, waiting, unconfirmed, load, login, logout} = state;
  return (
    <>
      {!account && !loadError && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />로그인 상태를 확인하고 있습니다.</p>}
      {loadError && (
        <>
          <ErrorNotice error={loadError} />
          <Button variant="outline" className="self-start" onClick={load}>다시 확인</Button>
        </>
      )}
      {account?.signed_in && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto min-w-0 truncate font-medium">{account.email ?? "ChatGPT에 로그인됨"}</p>
            <Button variant="outline" size="sm" onClick={() => void aiUsage()}>사용량 관리</Button>
            <Button variant="outline" size="sm" disabled={busy || waiting} onClick={() => void logout()}>로그아웃</Button>
          </div>
          <p className="leading-relaxed">AI 요청은 이 계정의 ChatGPT 요금제 사용량에서 나갑니다. 쓴 양을 보거나 이 앱의 한도를 정하려면 사용량 관리를 눌러 주세요.</p>
        </>
      )}
      {account && !account.signed_in && (waiting ? (
        <>
          <p className="flex items-center gap-2 text-sm" role="status"><Spinner />열린 브라우저에서 로그인을 마쳐 주세요.</p>
          <Button variant="outline" className="self-start" onClick={() => void aiCancel()}>로그인 취소</Button>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed">ChatGPT 계정으로 로그인하면 채팅으로 요청할 수 있습니다. 요청은 그 계정의 ChatGPT 요금제 사용량에서 나갑니다. 지금은 Plus와 Pro 요금제에서 쓸 수 있습니다.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void login(false)}>ChatGPT로 로그인</Button>
            {account.registered && <Button variant="outline" onClick={() => void login(true)}>다른 계정으로 로그인</Button>}
          </div>
        </>
      ))}
      {error && <ErrorNotice error={error} />}
      {unconfirmed && (
        <Alert>
          <AlertTitle>이 PC에서는 로그아웃했지만 OpenAI에서도 해제됐는지 확인하지 못했습니다.</AlertTitle>
          <AlertDescription>확실히 끊으려면 ChatGPT 설정에서 MUBLO Site Editor 연결을 해제해 주세요.</AlertDescription>
        </Alert>
      )}
      <p className="text-sm leading-relaxed text-muted-foreground">
        요청할 때 보고 있는 화면의 블록 내용과 헤더·푸터, 메뉴·게시판·팝업·FAQ·사이트 설정, 그리고 가운데 사이트 화면을 찍은 사진과 직접 붙인 그림이 OpenAI로 전송됩니다. 사이트에 로그인해 회원 정보나 주문 내역을 열어 두었다면 그것도 사진에 담기니, 다른 화면으로 옮긴 뒤 요청해 주세요. 사이트 비밀값은 보내지 않습니다.
      </p>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="ai-review">만든 화면을 AI가 확인</FieldLabel>
          <FieldDescription>내용이나 디자인을 바꾸면 AI가 미리보기를 보고, 요청과 다르면 한 번 고칩니다. 시간과 사용량이 더 듭니다.</FieldDescription>
        </FieldContent>
        <Switch id="ai-review" checked={review} onCheckedChange={onReviewChange} />
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="ai-retry">거절되면 한 번 더 시도</FieldLabel>
          <FieldDescription>사이트가 변경안을 받지 않으면 이유를 알려 주고 AI에 다시 만들게 합니다. 사용량이 더 듭니다.</FieldDescription>
        </FieldContent>
        <Switch id="ai-retry" checked={retry} onCheckedChange={onRetryChange} />
      </Field>
    </>
  );
}
