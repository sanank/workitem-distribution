import { chatPanel } from "../lib/chatpanel.js";
import { draftKey } from "../lib/drafts.js";

// Chat about the Workitem tool itself (home page). Runs in the tool folder.
export function render(_params, query) {
  return chatPanel({
    endpoint: "/api/tool/chat",
    attachments: "/api/tool/chat/attachments",
    mentions: "/api/tool/mentions",
    sessionKey: "connect-session:tool",
    draftKey: draftKey({ projId: null, view: "ask", field: "message" }),
    title: "Ask about Workitem",
    intro: "Ask anything about the Workitem tool: commands, the WI format, guardrails, the knowledge base, connect. The agent reads the tool's own spec and code (read-only) using your local Claude Code.",
    placeholder: "Ask about Workitem… (Enter to send, Shift+Enter for a new line)",
    suggestions: [
      "What is Workitem and when should I use it?",
      "Walk me through planning a new feature with /workitem --new.",
      "What does --revise do, with and without --doc?",
      "How do deferred tasks and scope enforcement work?",
      "How do I give a project a different name?",
    ],
    prefill: query.get("ask") || "",
  });
}
