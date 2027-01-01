import type { Locale } from "@/i18n/config";
import type { JoinError } from "@/lib/auth/invite-join";

type JoinWords = {
  title: string;
  password: string;
  confirmation: string;
  requirement: string;
  submit: string;
  submitting: string;
  signIn: string;
  error: Record<JoinError, string>;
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
    password: "New password",
    confirmation: "Repeat password",
    requirement: "At least 8 characters.",
    submit: "Join",
    submitting: "Joining…",
    signIn: "Go to the sign-in page",
    error: {
      link_invalid: "This link no longer works. Ask your Administrator for a new invitation.",
      try_again: "That did not go through. Press Join again.",
      too_short: "Use at least 8 characters.",
      too_long: "Use a shorter password.",
      mismatch: "Those two passwords are not the same.",
      not_saved: "Your password was not saved. Try again, or choose another one.",
      disabled: "Your password is saved, but this account cannot sign in now. Ask your Administrator.",
    },
  },
  "zh-Hans": {
    title: "您已被邀请加入 Awardley。",
    password: "新密码",
    confirmation: "重复密码",
    requirement: "至少 8 个字符。",
    submit: "加入",
    submitting: "正在加入…",
    signIn: "前往登录页面",
    error: {
      link_invalid: "此链接已失效。请联系组织管理员重新发送邀请。",
      try_again: "未能完成。请再次点击“加入”。",
      too_short: "请至少使用 8 个字符。",
      too_long: "请使用更短的密码。",
      mismatch: "两次输入的密码不一致。",
      not_saved: "密码未能保存。请重试，或换一个密码。",
      disabled: "密码已保存，但此账号目前无法登录。请联系组织管理员。",
    },
  },
};
