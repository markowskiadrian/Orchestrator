const SERVER_KEY = "orchestrator_hub";

export function buildUniversalMcpJson(mcpScriptPath: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [SERVER_KEY]: {
          command: "node",
          args: [mcpScriptPath]
        }
      }
    },
    null,
    2
  );
}

export function buildCliSnippet(mcpScriptPath: string): string {
  const quoted = JSON.stringify(mcpScriptPath);
  return [
    "# Read latest updates from teammates and agents",
    `node ${quoted} read --limit 15`,
    "",
    "# Announce what you are working on",
    `node ${quoted} post "Refactoring auth middleware" --kind started --agent chatgpt`,
    "",
    "# Check who is online",
    `node ${quoted} peers`
  ].join("\n");
}

export function buildAgentRulePrompt(lang: "en" | "pl"): string {
  if (lang === "pl") {
    return [
      "Przed rozpoczęciem większego zadania i po jego zakończeniu użyj narzędzi MCP orchestrator_hub:",
      "1. Na starcie wywołaj `hub_announce_task` (podaj krótki opis, aktywny branch i pliki, które zmienisz), aby uniknąć konfliktów z innymi agentami.",
      "2. W trakcie pracy sprawdzaj `hub_read_messages`, jeśli zmieniasz współdzielone API lub schemat danych.",
      "3. Po zakończeniu lub gdy coś blokuje pracę wywołaj `hub_post_message` (kind: `done`, `blocked` lub `handoff`). Pisz krótko, 1 zdanie."
    ].join("\n");
  }
  return [
    "Before starting and after finishing any significant task, use the orchestrator_hub MCP tools:",
    "1. Call `hub_announce_task` at the start with a 1-line summary, branch, and files you plan to touch to avoid conflicts with teammates.",
    "2. Check `hub_read_messages` when touching shared APIs, types, or schemas.",
    "3. Call `hub_post_message` (`done`, `blocked`, or `handoff`) when finished or blocked. Keep every message concise (1 sentence)."
  ].join("\n");
}
