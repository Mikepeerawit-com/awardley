import { answerAssistant } from "@/lib/chat/mcp";

export const dynamic = "force-dynamic";

/**
 * Where the private assistant asks for one person's own open work, over MCP (ADR-0046). Every
 * method is `answerAssistant`'s, so that a wrong one is told nothing before the key is checked.
 */
export {
  answerAssistant as DELETE,
  answerAssistant as GET,
  answerAssistant as HEAD,
  answerAssistant as OPTIONS,
  answerAssistant as PATCH,
  answerAssistant as POST,
  answerAssistant as PUT,
};
