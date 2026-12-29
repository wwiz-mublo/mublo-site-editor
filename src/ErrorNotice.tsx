import {aiUsage, type AppError} from "./api";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";

/** 사이트·앱의 설명만으로는 다음에 할 일을 알기 어려운 오류의 안내. */
const nextSteps: Record<string, string> = {
  SITE_EDITOR_UNAVAILABLE: "사이트 관리자의 확장 기능에서 ‘앱 연결’ 플러그인을 켜 주세요.",
  CLIENT_UNKNOWN: "사이트 관리자의 플러그인 > 앱 연결에서 등록한 클라이언트 ID인지 확인해 주세요.",
  CLIENT_REVOKED: "계속 쓰려면 사이트 관리자에서 앱을 새로 등록한 뒤 다시 연결해 주세요.",
  SIGNATURE_INVALID: "비밀값을 잃어버렸다면 사이트 관리자에서 앱을 새로 등록해 주세요.",
  RESOURCE_REVISION_CONFLICT: "미리 본 뒤 사이트가 바뀌었습니다. 지금 화면을 확인하고 다시 요청해 주세요.",
  RESTORE_RESOURCE_CHANGED: "이 뒤에 같은 곳을 고친 변경이 있으면 그것부터 되돌려 주세요.",
  AI_SIGNED_OUT: "설정 > AI에서 로그아웃한 뒤 다시 로그인해 주세요.",
  AI_USAGE_LIMIT: "ChatGPT의 사용량 화면에서 남은 양과 이 앱의 한도를 확인해 주세요. 블록을 눌러 옮기거나 숨기는 것은 AI 없이도 됩니다.",
  AI_NOT_ELIGIBLE: "ChatGPT Plus나 Pro 요금제 계정인지 확인해 주세요. 다른 계정을 쓰려면 설정 > AI에서 로그아웃한 뒤 다시 로그인해 주세요.",
};

export function ErrorNotice({error}: {error: AppError}) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{error.message}</AlertTitle>
      {nextSteps[error.code] && <AlertDescription>{nextSteps[error.code]}</AlertDescription>}
      {error.code === "AI_USAGE_LIMIT" && <Button variant="outline" size="sm" className="mt-2 justify-self-start" onClick={() => void aiUsage()}>사용량 관리</Button>}
    </Alert>
  );
}
