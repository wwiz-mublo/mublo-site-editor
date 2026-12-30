/** 한 번에 AI 에 보내는 첨부 그림 수. 이어서 고칠 때 다시 보내는 지난 그림도 센다. */
export const MAX_IMAGES = 4;

/** 요청에 붙인 그림 */
export interface Picture {
  /** 화면과 AI 에 보이는 data URL. 투명한 곳은 흰색이다. */
  view: string;
  /** 사이트에 올릴 원본 */
  file: File;
}

const MAX_EDGE = 2048;

/** 이보다 큰 그림은 줄여 올린다. 서버의 올리기 한도(PHP 기본 8MB)에 걸리지 않게 한다. */
const MAX_UPLOAD = 5 * 1024 * 1024;
/** 사이트가 만드는 공개 사본의 최대 너비 */
const MAX_WIDTH = 1920;

async function draw(file: File, scaleOf: (width: number, height: number) => number, background?: string): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, scaleOf(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d")!;
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** 그림 파일을 AI 에 보낼 수 있게 읽는다. 큰 그림은 줄이고, 투명한 곳은 흰색으로 채운다. */
export async function readImage(file: File): Promise<Picture> {
  const canvas = await draw(file, (width, height) => MAX_EDGE / Math.max(width, height), "#fff");
  return {view: canvas.toDataURL("image/jpeg", 0.9), file};
}

/** 사이트가 받는 형식이면 그 확장자. 파일 이름은 실제 형식과 다를 수 있어 내용으로 본다. */
export function formatOf(bytes: Uint8Array): "png" | "jpg" | "gif" | "webp" | undefined {
  const text = String.fromCharCode(...bytes.subarray(0, 12));
  if (text.startsWith("\x89PNG")) return "png";
  if (text.startsWith("\xff\xd8\xff")) return "jpg";
  if (text.startsWith("GIF8")) return "gif";
  if (/^RIFF[^]{4}WEBP/.test(text)) return "webp";
}

/** 휴대폰 사진처럼 돌려서 보라는 표시(EXIF 방향)가 있는 JPEG 인지 */
export function isTurned(bytes: Uint8Array): boolean {
  if (formatOf(bytes) !== "jpg") return false;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    // 그림 내용(SOS)이 나오기 전까지 조각을 차례로 본다.
    for (let at = 2; data.getUint8(at) === 0xff && data.getUint8(at + 1) !== 0xda; at += 2 + data.getUint16(at + 2)) {
      // "Exif" 로 시작하는 APP1
      if (data.getUint8(at + 1) !== 0xe1 || data.getUint32(at + 4) !== 0x45786966) continue;
      const tiff = at + 10;
      const little = data.getUint16(tiff) === 0x4949;
      const tags = tiff + data.getUint32(tiff + 4, little);
      for (let i = 0; i < data.getUint16(tags, little); i++) {
        const tag = tags + 2 + i * 12;
        if (data.getUint16(tag, little) === 0x0112) return data.getUint16(tag + 8, little) > 1;
      }
      return false;
    }
  } catch {
    // 잘린 파일이면 표시가 없는 것으로 본다.
  }
  return false;
}

/**
 * 사이트에 올릴 이름과 내용. 되도록 원본 그대로 두고, 너무 크거나 사이트가 받지 않는 형식이면 바꾼다.
 * 사이트는 사본을 만들며 방향 표시를 지우기만 하므로, 표시가 있는 사진은 여기서 바로 세운다.
 */
export async function toUpload({file}: Picture): Promise<{name: string; bytes: Uint8Array}> {
  const base = file.name.replace(/\.[^.]*$/, "") || "image";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = formatOf(bytes);
  // GIF 는 다시 그리면 움직임이 사라진다.
  if (format && ((bytes.length <= MAX_UPLOAD && !isTurned(bytes)) || format === "gif")) return {name: `${base}.${format}`, bytes};
  const canvas = await draw(file, (width) => MAX_WIDTH / width);
  const to = format === "jpg" ? "jpg" : "png";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, to === "jpg" ? "image/jpeg" : "image/png", 0.92));
  if (!blob) throw new Error("그림을 바꾸지 못함");
  return {name: `${base}.${to}`, bytes: new Uint8Array(await blob.arrayBuffer())};
}
