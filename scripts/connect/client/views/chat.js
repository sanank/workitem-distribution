import { scratchPage } from "../lib/scratch.js";

// Project chat: #/chat, #/chat/<scratch id>. `#/chat?ask=<text>` starts a new one with that text ("Ask about this").
export function render([id], query) {
  return scratchPage({
    view: "chat",
    id,
    query,
    texts: {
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
    },
  });
}
