import {useCallback, useEffect, useState} from "react";
import {aiAccount, aiLogin, aiLogout, toAppError, type AiAccount, type AppError} from "./api";

export type AccountState = ReturnType<typeof useAccount>;

/** ChatGPT 로그인 상태. 브라우저에서 로그인하는 동안 설정 창을 닫거나 다른 메뉴를 봐도 이어진다. */
export function useAccount() {
  const [account, setAccount] = useState<AiAccount | null>(null);
  /** 로그인 상태를 읽지 못한 이유 */
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [waiting, setWaiting] = useState(false);
  /** 이 PC 에서는 로그아웃했지만 OpenAI 에서도 해제됐는지 모른다. */
  const [unconfirmed, setUnconfirmed] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    aiAccount().then(setAccount, (reason) => setLoadError(toAppError(reason)));
  }, []);
  useEffect(load, [load]);

  async function run(work: () => Promise<AiAccount>) {
    setWaiting(true);
    setError(null);
    setUnconfirmed(false);
    try {
      setAccount(await work());
    } catch (reason) {
      const failure = toAppError(reason);
      if (failure.code !== "AI_CANCELLED") setError(failure);
    }
    setWaiting(false);
  }
  const login = (other: boolean) => run(() => aiLogin(other));
  const logout = () => run(async () => {
    setUnconfirmed(!(await aiLogout()));
    return aiAccount();
  });

  return {account, loadError, error, waiting, unconfirmed, load, login, logout};
}
