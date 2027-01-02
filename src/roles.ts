import { readFileSync } from "node:fs";
import type { FusionOptions, ModelRef } from "./options.ts";

export interface Permission {
  action: string;
  resource: string;
  effect: "allow" | "ask" | "deny";
}

export interface RoleSpec {
  description: string;
  steps: number;
  tools: readonly string[];
}

/** `explore` replaces OpenCode's built-in of the same name. The built-in `general` is used as it is. */
export const ROLES = {
  explore: {
    description: "Read-only codebase tracing and mapping with read, glob, and grep; no general shell, so pass other command output as a file path.",
    steps: 45,
    tools: ["read", "glob", "grep"],
  },
  reviewer: {
    description: "One fresh-context advisory review of a plan, a diff, or a problem you are stuck on; no general shell, so save the diff or evidence to a file and pass its path.",
    steps: 40,
    tools: ["read", "glob", "grep"],
  },
} as const satisfies Record<string, RoleSpec>;

export type RoleName = keyof typeof ROLES;
export const ROLE_NAMES = Object.keys(ROLES) as RoleName[];

export function loadPrompt(role: RoleName): string {
  return readFileSync(new URL(`../prompts/${role}.md`, import.meta.url), "utf8").trim();
}

const rule = (action: string, effect: Permission["effect"] = "allow", resource = "*"): Permission => ({ action, resource, effect });

/** Rules appended after the agent's existing ones; the last matching rule wins. */
export function rolePermissions(role: RoleName, options: FusionOptions): Permission[] {
  return [
    rule("*", "deny"),
    ...ROLES[role].tools.map((tool) => rule(tool)),
    ...options.readOnlyCommands.map((pattern) => rule("shell", "allow", pattern)),
    ...options.readOnlySkills.map((id) => rule("skill", "allow", id)),
    rule("read", "ask", "*.env"),
    rule("read", "ask", "*.env.*"),
    rule("read", "allow", "*.env.example"),
    rule("external_directory", "ask"),
    rule("external_directory", "allow", `${options.scratchDir}/*`),
    rule("subagent", "deny"),
    rule("question", "deny"),
    rule("skill", "deny", "fusion"),
  ];
}

export function roleModel(role: RoleName, options: FusionOptions): ModelRef | undefined {
  return options.roles[role]?.model ?? options.defaultModel;
}

export function enabledRoles(options: FusionOptions): RoleName[] {
  return ROLE_NAMES.filter((role) => !options.roles[role]?.disabled);
}

/** Minimal shape of OpenCode's mutable Agent.Info that this plugin writes. */
export interface AgentDraft {
  description?: string;
  mode?: string;
  system?: string;
  steps?: number;
  model?: ModelRef;
  permissions?: Permission[];
}

/** Applies a role's defaults to an agent draft. User config is merged after plugins, so it still wins. */
export function applyRole(
  agent: AgentDraft,
  role: RoleName,
  options: FusionOptions,
  prompt: string,
  modelOverride?: ModelRef,
): void {
  agent.description = ROLES[role].description;
  agent.mode = "subagent";
  agent.system = options.readOnlyCommands.length > 0
    ? `${prompt}\n\nException to the no-shell rule above: you may run only these shell commands: ${options.readOnlyCommands.map((pattern) => `\`${pattern}\``).join(", ")}. Anything else is denied; don't chain other commands.`
    : prompt;
  agent.steps = options.roles[role]?.steps ?? ROLES[role].steps;
  const model = modelOverride ?? roleModel(role, options);
  if (model) agent.model = { ...model };
  agent.permissions = [...(agent.permissions ?? []), ...rolePermissions(role, options)];
}
