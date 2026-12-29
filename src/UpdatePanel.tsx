import {useCallback, useEffect, useState} from "react";
import {version} from "../package.json";
import {cancelUpdate, checkUpdate, downloadUpdate, onUpdateProgress, showUpdate, toAppError, type AppError, type Available} from "./api";
import {ErrorNotice} from "./ErrorNotice";
import {Button} from "@/components/ui/button";
import {Spinner} from "@/components/ui/spinner";

export type Update = ReturnType<typeof useUpdate>;

/** 업데이트를 앱을 켤 때 한 번 확인하고, 사용자가 누르면 받는다. 창을 닫거나 사이트를 바꿔도 받기는 이어진다. */
export function useUpdate() {
  const [found, setFound] = useState<Available | null>(null);
  const [step, setStep] = useState<"checking" | "idle" | "downloading" | "saved">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<AppError | null>(null);

  const check = useCallback(async () => {
    setError(null);
    setStep("checking");
    try {
      setFound(await checkUpdate());
    } catch (reason) {
      setError(toAppError(reason));
    }
    setStep("idle");
  }, []);
  // 저절로 한 확인은 실패해도 알리지 않는다. 설정에서 업데이트를 열면 다시 확인한다.
  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    const stop = onUpdateProgress(setProgress);
    return () => void stop.then((off) => off());
  }, []);

  async function download() {
    setError(null);
    setProgress(0);
    setStep("downloading");
    try {
      await downloadUpdate();
      setStep("saved");
    } catch (reason) {
      const failure = toAppError(reason);
      if (failure.code !== "UPDATE_CANCELLED") setError(failure);
      setStep("idle");
    }
  }
  const reveal = () => { setError(null); showUpdate().catch((reason) => { setError(toAppError(reason)); setStep("idle"); }); };

  return {found, step, progress, error, check, download, reveal};
}

/** 릴리즈 글의 마크다운에서 기호만 걷어 낸다. */
const plain = (notes: string) => notes.replace(/^#+ /gm, "").replace(/\*\*/g, "").replace(/^[-*] /gm, "• ").trim();

export function UpdatePanel({update}: {update: Update}) {
  const {found, step, progress, error, check, download, reveal} = update;
  const notes = found && plain(found.notes);
  // 열 때 한 번만 확인한다.
  useEffect(() => { if (!found && step === "idle") void check(); }, []);
  return (
    <>
      <p className="leading-relaxed">{found ? `${found.version} 버전으로 업데이트할 수 있습니다. 지금 버전은 ${version}입니다.` : `지금 버전은 ${version}입니다.${step === "idle" && !error ? " 최신 버전입니다." : ""}`}</p>
      {notes && <div tabIndex={0} role="region" aria-label="바뀐 내용" className="min-h-24 overflow-y-auto rounded-md bg-muted p-3 leading-relaxed wrap-anywhere whitespace-pre-wrap">{notes}</div>}
      {found && (
        <p className="leading-relaxed text-muted-foreground">
          {step === "saved"
            ? "다운로드 폴더에 받았고, GitHub에 올라온 파일과 같은지 확인했습니다. 앱을 닫고 받은 파일을 실행하세요. 적용하지 않은 미리보기와 대화는 앱을 닫으면 사라집니다. ‘Windows의 PC 보호’ 창이 뜨면 추가 정보 > 실행을 누르세요."
            : "설치 파일을 GitHub에서 다운로드 폴더로 받습니다. 저절로 설치하지 않습니다."}
        </p>
      )}
      {error && <ErrorNotice error={error} />}
      <div className="flex min-h-8 items-center gap-3">
        {step === "checking" && <p className="flex items-center gap-2" role="status"><Spinner />확인하고 있습니다.</p>}
        {step === "downloading" && <Button variant="outline" onClick={() => void cancelUpdate()}>취소</Button>}
        {step === "downloading" && <p className="flex items-center gap-2 tabular-nums" role="status"><Spinner />받고 있습니다. {progress}%</p>}
        {!found && step === "idle" && <Button variant="outline" onClick={() => void check()}>다시 확인</Button>}
        {found && step === "idle" && <Button onClick={() => void download()}>다운로드</Button>}
        {step === "saved" && <Button onClick={reveal}>폴더 열기</Button>}
      </div>
    </>
  );
}
