import type { Locale } from "@/i18n/config";
import type { JoinRefusal } from "@/lib/auth/invite-join";

type JoinWords = {
  title: string;
  submit: string;
  submitting: string;
  signIn: string;
  error: Record<JoinRefusal, string>;
};

/**
 * What the Join page says, in every language at once (#218).
 *
 * Beside its page rather than in `src/messages/`, because those catalogues answer in the
 * one language a reader has chosen and this reader has not chosen yet (ADR-0011). The
 * type is what `messages.test.ts` is for the others: a language or a refusal with no
 * sentence does not compile.
 */
export const joinWording: Record<Locale, JoinWords> = {
  en: {
    title: "You have been invited to join Awardley.",
    submit: "Join",
    submitting: "Joining…",
    signIn: "Go to the sign-in page",
    error: {
      link_invalid: "This link no longer works. Ask your Administrator for a new invitation.",
      try_again: "That did not go through. Press Join again.",
    },
  },
  "zh-Hans": {
    title: "您已被邀请加入 Awardley。",
    submit: "加入",
    submitting: "正在加入…",
    signIn: "前往登录页面",
    error: {
      link_invalid: "此链接已失效。请联系组织管理员重新发送邀请。",
      try_again: "未能完成。请再次点击“加入”。",
    },
  },
};
