import { scratchPage } from "../lib/scratch.js";

// Home chat: #/ask, #/ask/<scratch id>. General; it can also answer questions about Workitem itself.
export function render([id], query) {
  return scratchPage({
    view: "ask",
    id,
    query,
    texts: {
      title: "Ask the agent",
      intro: "Think something through with the agent, or ask anything about Workitem: commands, the WI format, guardrails, the knowledge base, connect. It uses read-only tools and runs your local Claude Code.",
      placeholder: "Ask anything… (Enter to send, Shift+Enter for a new line)",
      suggestions: [
        "What is Workitem and when should I use it?",
        "Walk me through planning a new feature with /workitem --new.",
        "What does --revise do, with and without --doc?",
        "How do deferred tasks and scope enforcement work?",
        "How do I give a project a different name?",
      ],
    },
  });
}
