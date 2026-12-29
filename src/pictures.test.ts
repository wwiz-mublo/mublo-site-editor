import {expect, test, vi} from "vitest";
import {formatOf, toUpload} from "./image";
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
