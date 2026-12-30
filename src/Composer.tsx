import {useRef, useState, type ClipboardEvent, type KeyboardEvent} from "react";
import {ImagePlusIcon, SendHorizontalIcon, XIcon} from "lucide-react";
import {aiUsage} from "./api";
import {MAX_IMAGES, readImage, type Picture} from "./image";
import {MAX_REQUEST_LENGTH} from "./prompt";
import {Button} from "@/components/ui/button";
import {InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea} from "@/components/ui/input-group";
import {Spinner} from "@/components/ui/spinner";

/** 채팅으로 요청할 수 있는지. 못 하면 그 이유 */
export type AiState = "ready" | "checking" | "failed" | "signedOut" | "notAllowed" | "noSite";

const blocked: Record<Exclude<AiState, "ready" | "checking">, string> = {
  failed: "AI를 쓸 수 있는지 확인하지 못했습니다.",
  signedOut: "채팅으로 요청하려면 ChatGPT에 로그인해 주세요.",
  noSite: "ChatGPT에 로그인되어 있습니다. 사이트를 연결하면 바로 요청할 수 있습니다.",
  notAllowed: "이 앱은 보기만 허용되어 있습니다. 고치려면 사이트 관리자의 플러그인 > 앱 연결에서 권한을 바꾸고 앱을 다시 시작해 주세요.",
};

interface Props {
  ai: AiState;
  busy: boolean;
  /** 미리보기에 이어서 고치는 중 */
  following: boolean;
  onAsk: (request: string, images: Picture[]) => Promise<boolean>;
  onOpenAi: () => void;
  onRetryAi: () => void;
}

export function Composer({ai, busy, following, onAsk, onOpenAi, onRetryAi}: Props) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<Picture[]>([]);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const canSend = ai === "ready" && !busy && !adding && text.trim() !== "";

  async function send() {
    if (!canSend) return;
    const request = text.trim();
    const attached = images;
    setText("");
    setImages([]);
    setProblem("");
    // 안 됐으면 고쳐서 다시 보낼 수 있게 돌려준다. 그 사이 새로 적은 글이나 붙인 그림은 지우지 않는다.
    if (await onAsk(request, attached)) return;
    setText((now) => now || request);
    setImages((now) => (now.length > 0 ? now : attached));
  }

  async function attach(files: File[]) {
    if (adding || files.length === 0) return;
    setAdding(true);
    const read = await Promise.allSettled(files.slice(0, MAX_IMAGES).map(readImage));
    const added = read.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const room = MAX_IMAGES - images.length;
    setImages([...images, ...added.slice(0, room)]);
    setProblem(added.length < read.length ? "그림으로 읽을 수 없는 파일은 뺐습니다." : files.length > room ? `그림은 ${MAX_IMAGES}장까지 붙일 수 있습니다.` : "");
    setAdding(false);
  }

  function onPaste(event: ClipboardEvent) {
    const {files} = event.clipboardData;
    // 엑셀이나 워드에서 복사하면 글과 그림이 함께 온다. 그때는 글을 붙인다.
    if (files.length === 0 || event.clipboardData.getData("text/plain") !== "") return;
    event.preventDefault();
    void attach([...files]);
  }

  function onKeyDown(event: KeyboardEvent) {
    // 한글을 조합하는 중의 Enter 는 글자를 확정하는 것이다.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  }

  if (ai === "checking") {
    return <p className="flex items-center gap-2 rounded-md bg-muted p-3 text-sm text-muted-foreground" role="status"><Spinner />AI를 준비하고 있습니다.</p>;
  }
  if (ai !== "ready") {
    return (
      <div className="flex flex-col gap-2 rounded-md bg-muted p-3 text-sm">
        <p>{blocked[ai]}</p>
        {ai === "failed" && <Button className="self-start" onClick={onRetryAi}>다시 확인</Button>}
        {ai === "signedOut" && <Button className="self-start" onClick={onOpenAi}>AI 설정 열기</Button>}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {/* 보내기 버튼이 꺼져 있어도 적는 칸과 그림은 흐려지지 않게 한다. */}
      <InputGroup className="bg-transparent! opacity-100! dark:bg-input/30!">
        <InputGroupTextarea aria-label="요청" rows={3} className="max-h-48" maxLength={MAX_REQUEST_LENGTH} value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} placeholder={following ? "이어서 고칠 것을 적어 주세요. 예: 제목을 더 크게" : "예: 메인 위쪽에 신상품 소개를 넣어 줘"} />
        {images.length > 0 && (
          <InputGroupAddon align="block-start">
            {images.map((image, i) => (
              <span key={i} className="relative">
                <img src={image.view} alt={`첨부한 그림 ${i + 1}`} className="size-14 rounded-md border bg-white object-cover" />
                <Button variant="secondary" size="icon-xs" className="absolute -top-1.5 -right-1.5 size-5 rounded-full border" aria-label={`그림 ${i + 1} 빼기`} title="빼기"
                  onClick={() => setImages(images.filter((_, at) => at !== i))}><XIcon /></Button>
              </span>
            ))}
          </InputGroupAddon>
        )}
        <InputGroupAddon align="block-end">
          <InputGroupButton size="icon-xs" aria-label="그림 첨부" title="그림 첨부 (Ctrl+V로 붙여 넣을 수도 있습니다)" disabled={adding || images.length >= MAX_IMAGES} onClick={() => picker.current?.click()}>
            {adding ? <Spinner /> : <ImagePlusIcon />}
          </InputGroupButton>
          <input ref={picker} type="file" accept="image/*" multiple hidden aria-label="그림 파일" onChange={(e) => { void attach([...e.target.files ?? []]); e.target.value = ""; }} />
          <InputGroupText className="text-xs font-normal">{busy ? "지금 작업을 마치면 보낼 수 있습니다" : "Shift+Enter 줄바꿈 · Ctrl+V 그림"}</InputGroupText>
          <InputGroupButton variant="default" size="icon-xs" className="ml-auto" aria-label="보내기" title="보내기" disabled={!canSend} onClick={() => void send()}>
            <SendHorizontalIcon />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {problem && <p className="text-xs text-muted-foreground" role="alert">{problem}</p>}
      <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        ChatGPT 요금제 사용 중
        <button type="button" className="underline-offset-4 hover:text-foreground hover:underline" onClick={() => void aiUsage()}>사용량 관리</button>
      </p>
    </div>
  );
}
