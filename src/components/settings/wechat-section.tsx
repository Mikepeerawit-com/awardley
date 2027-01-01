import { cookies } from "next/headers";
import { getFormatter } from "next-intl/server";

import { WechatCard } from "@/components/settings/wechat-card";
import { instantDayFormat } from "@/lib/calendar-date";
import { orgSettingsOf } from "@/lib/org/org";
import { chatConnection } from "@/lib/chat/connection";

/**
 * WeChat, in Settings (ADR-0046): the reader's own, like everything else on that screen.
 *
 * Nothing at all for somebody it is not switched on for. That is only what they see: the
 * actions behind the button ask the same question again.
 */
export async function WechatSection() {
  const store = await cookies();
  const connection = await chatConnection(store);

  if (connection === null) return null;

  const { orgId, connectedAt } = connection;
  const [{ timezone }, format] = await Promise.all([orgSettingsOf(orgId), getFormatter()]);

  return (
    <WechatCard
      orgId={orgId}
      connectedOn={
        connectedAt === null
          ? null
          : format.dateTime(new Date(connectedAt), instantDayFormat(timezone))
      }
    />
  );
}
