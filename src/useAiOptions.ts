import {useState} from "react";

/** 사이트가 거절한 변경안을 AI 에 다시 만들게 할지. 사용량이 더 들어 기본은 끈다. */
const RETRY_KEY = "ai.retry";
/** AI 가 만든 화면을 스스로 확인할지. 끄지 않으면 켜져 있다. */
const REVIEW_KEY = "ai.review";

/** 이 PC 에 기억하는 AI 설정 */
export function useAiOptions() {
  const [retry, setRetry] = useState(() => localStorage.getItem(RETRY_KEY) === "1");
  const [review, setReview] = useState(() => localStorage.getItem(REVIEW_KEY) !== "0");
  return {
    retry, review,
    onRetryChange: (next: boolean) => { setRetry(next); localStorage.setItem(RETRY_KEY, next ? "1" : "0"); },
    onReviewChange: (next: boolean) => { setReview(next); localStorage.setItem(REVIEW_KEY, next ? "1" : "0"); },
  };
}
