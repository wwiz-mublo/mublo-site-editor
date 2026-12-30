import {expect, test, vi} from "vitest";
import {formatOf, isTurned, toUpload} from "./image";
import {placePictures} from "./pictures";

const op = (input: Record<string, unknown>) => [{op_id: "op_01", tool: "site.images", target: {}, input}];

test("변경안이 쓰는 그림만 한 번씩 올려 자료 ID 로 바꾼다", async () => {
  const upload = vi.fn(async (at: number) => 100 + at);
  const made = await placePictures(op({logo_pc: {asset_id: "image_2"}, logo_mobile: {asset_id: "image_2"}, og_image: {asset_id: 7}, title: "image_1"}), 2, upload);
  expect(made).toEqual(op({logo_pc: {asset_id: 101}, logo_mobile: {asset_id: 101}, og_image: {asset_id: 7}, title: "image_1"}));
  expect(upload.mock.calls).toEqual([[1]]);
});

test("붙이지 않은 그림을 쓰면 아무것도 올리지 않고 멈춘다", async () => {
  const upload = vi.fn(async () => 1);
  await expect(placePictures(op({favicon: {asset_id: "image_1"}, logo_pc: {asset_id: "image_3"}}), 1, upload)).rejects.toMatchObject({code: "AI_ANSWER_INVALID"});
  expect(upload).not.toHaveBeenCalled();
});

test("원본을 그대로 올리고, 확장자는 실제 형식으로 맞춘다", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  const {name, bytes} = await toUpload({view: "", file: new File([png], "우리 로고.v2.jpg")});
  expect(name).toBe("우리 로고.v2.png");
  expect([...bytes]).toEqual([...png]);
  expect(formatOf(new TextEncoder().encode("RIFF1234WEBP"))).toBe("webp");
  expect(formatOf(new TextEncoder().encode("<svg></svg>"))).toBeUndefined();
});

/** 방향 표시가 든 JPEG 의 앞부분. 화면 비율 정보(APP0)가 먼저 오는 파일도 있다. */
function jpeg(orientation: number, little: boolean) {
  const u16 = (n: number) => little ? [n & 255, n >> 8] : [n >> 8, n & 255];
  const u32 = (n: number) => little ? [...u16(n), 0, 0] : [0, 0, ...u16(n)];
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(2),
    ...u16(0x0100), ...u16(4), ...u32(1), ...u32(4000), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xe1, 0, tiff.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, 0xff, 0xda]);
}

test("돌려서 보라는 표시가 있는 사진만 가려낸다", () => {
  for (const little of [true, false]) {
    expect([1, 3, 6, 8].map((n) => isTurned(jpeg(n, little)))).toEqual([false, true, true, true]);
  }
  expect(isTurned(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 0]))).toBe(false);
  expect(isTurned(jpeg(6, true).subarray(0, 30))).toBe(false);
  expect(isTurned(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
});
