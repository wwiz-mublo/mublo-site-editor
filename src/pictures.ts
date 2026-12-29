import type {Operation} from "./snapshot";

/** AI 가 자료 ID 대신 적는 붙인 그림의 이름. `image_1` 부터다. */
export const pictureName = (at: number) => `image_${at + 1}`;

/**
 * 변경안이 쓰는 붙인 그림만 올려 자료 ID 로 바꾼다.
 * `upload` 는 몇 번째 그림(0부터)인지 받아 자료 ID 를 준다.
 */
export async function placePictures(operations: Operation[], count: number, upload: (at: number) => Promise<number>): Promise<Operation[]> {
  const ids = new Map<string, number>();
  const collect = (value: unknown, key = "") => {
    if (typeof value === "object" && value !== null) Object.entries(value).forEach(([k, v]) => collect(v, k));
    else if (isName(key, value)) ids.set(value, 0);
  };
  collect(operations);
  if (ids.size === 0) return operations;

  const names = Array.from({length: count}, (_, at) => pictureName(at));
  if ([...ids.keys()].some((name) => !names.includes(name))) {
    throw {code: "AI_ANSWER_INVALID", message: "AI가 붙이지 않은 그림을 쓰려고 해서 멈췄습니다. 그림을 붙여 다시 요청해 주세요."};
  }
  for (const name of ids.keys()) ids.set(name, await upload(names.indexOf(name)));
  return JSON.parse(JSON.stringify(operations), (key, value) => (isName(key, value) ? ids.get(value) : value));
}

const isName = (key: string, value: unknown): value is string => /^(mobile_)?asset_id$/.test(key) && typeof value === "string" && value.startsWith("image_");
