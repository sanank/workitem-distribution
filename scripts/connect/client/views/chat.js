import { get, PROJECT_ID } from "../lib/api.js";
import { chatPanel } from "../lib/chatpanel.js";
import { draftKey } from "../lib/drafts.js";

// Project chat. `#/chat?ask=<text>` pre-fills the box ("Ask about this" buttons).
export async function render(_params, query) {
  let linkBase = null;
  try {
    linkBase = (await get("/api/project")).root;
  } catch {}
  return chatPanel({
    endpoint: "/api/chat",
    attachments: "/api/chat/attachments",
    mentions: "/api/mentions",
    sessionKey: `connect-session:${PROJECT_ID}`,
    draftKey: draftKey({ projId: PROJECT_ID, view: "chat", field: "message" }),
    title: "Ask the agent",
    intro: "The agent answers from this project's workitems, docs, graph and code using read-only tools. It runs your local Claude Code.",
    placeholder: "Ask about past work, docs or the project… (Enter to send, Shift+Enter for a new line)",
    suggestions: [
      "What is in progress right now, and what is blocking it?",
      "Summarise the last three completed workitems.",
      "Which docs are stale and why?",
      "What work was deferred, and to which WIs?",
      "How is the project structured?",
    ],
    prefill: query.get("ask") || "",
    linkBase,
  });
}
