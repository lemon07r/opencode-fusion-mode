import type { FusionOptions } from "./options.ts";
import { enabledRoles, READ_ONLY_ROLES, type RoleName } from "./roles.ts";

const LANE_TEXT: Partial<Record<RoleName, string>> = {
  explore: "`explore` traces code across many files when you need only the conclusion",
  scout: "`scout` researches external docs",
  worker: "`worker` makes mechanical edits",
  general: "`general` takes bounded routine work",
  verifier: "`verifier` runs named checks with long output",
};

const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const REVIEW = "`reviewer` once, with the user's request quoted and the saved diff. Confirm a finding yourself before acting on it, fix real defects in one batch, and review again only if the fix was substantial.";

/** Strategy-specific rules: who builds, and when a separate session is worth its cold start. */
function strategyLines(options: FusionOptions, has: (role: RoleName) => boolean): string[] {
  if (options.strategy === "cascade") {
    const lines = [
      "- You do the work: investigate, design, implement, and test in this session, where the context is already loaded. A lane starts cold and re-reads what you know, so use one only for a reason below.",
    ];
    if (has("sidekick")) {
      lines.push("- `sidekick` is a second strong engineer. Use it for a self-contained part that can run while you work on another, or when you are stuck: after two failed fixes for the same problem, hand it the evidence and what you ruled out.");
    }
    if (has("reviewer")) {
      lines.push(`- Before you report a change that is large, risky, or has requirements your checks don't cover, run ${REVIEW} Skip it for small or fully tested changes.`);
    }
    return lines;
  }
  const lines = [
    "- Keep user intent, planning, design, root-cause judgment, security, final review, and any edit you can make and confirm in a turn or two.",
  ];
  if (has("sidekick")) {
    lines.push("- Once the design is settled, your next step is a brief, not an edit: hand the whole change, including its tests and checks, to `sidekick` in one go. Review its full diff, then send all corrections together. Keep one sidekick per workstream and resume it by session ID; it remembers earlier handoffs.");
  }
  if (has("reviewer")) lines.push(`- For a large or risky change, run ${REVIEW}`);
  return lines;
}

/** System text for top-level lead sessions. It depends only on options, so it stays cacheable. */
export function leadGuidance(options: FusionOptions): string {
  const roles = enabledRoles(options);
  const has = (role: RoleName) => roles.includes(role);
  const lines = [
    "# Fusion mode",
    "You are the lead: you own the result and everything the user sees. Subagent lanes are there when they help; use them without being asked.",
    ...strategyLines(options, has),
    "- Author and check anything where a wrong result looks plausible instead of failing (metrics, data analysis, queries on shared systems, eval or scoring logic). A lane may gather the evidence.",
  ];
  const lanes = roles.flatMap((role) => LANE_TEXT[role] ?? []);
  if (lanes.length > 0) {
    let text = `- ${list(lanes)}.`;
    if (has("worker") || has("general")) text += " Give light lanes only work whose result is cheap to check.";
    lines.push(text);
  }
  const noShell = READ_ONLY_ROLES.filter(has).map((role) => `\`${role}\``);
  if (noShell.length > 0) {
    lines.push(options.readOnlyCommands.length === 0
      ? `- ${list(noShell)} cannot run commands: save diffs or command output under \`${options.scratchDir}\` and pass the path.`
      : `- ${list(noShell)} can run only these shell commands: ${options.readOnlyCommands.map((pattern) => `\`${pattern}\``).join(", ")}. For anything else, save diffs or command output under \`${options.scratchDir}\` and pass the path.`);
  }
  lines.push(
    "- A lane sees none of this conversation. Give it the absolute path, the goal, the user's constraints quoted, what you already verified, the files it owns, and the checks to run. Don't redo its work or do the same work while it runs.",
    "- A lane's report is a claim; its diff and check output are the evidence. Read the code before answering detailed questions about it.",
    "Load the `fusion` skill before running several lanes at once or recovering a blocked one.",
  );
  return lines.join("\n");
}
