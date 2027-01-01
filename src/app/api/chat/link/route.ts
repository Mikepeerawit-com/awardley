import { answerBot } from "@/lib/chat/bot-request";
import { redeemConnectCode } from "@/lib/chat/connection";

export const dynamic = "force-dynamic";

/**
 * Where the bot hands over a Connect Code and the chat ID it came from (ADR-0046). Who may
 * call it, and with what, is `answerBot`'s to say; every method is its, so that a wrong one is
 * told nothing before the key is checked.
 */
const handle = (request: Request): Promise<Response> =>
  answerBot(request, ["senderId", "code"], redeemConnectCode);

export {
  handle as DELETE,
  handle as GET,
  handle as HEAD,
  handle as OPTIONS,
  handle as PATCH,
  handle as POST,
  handle as PUT,
};
