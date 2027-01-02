import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseModel, type FusionOptions, type ModelRef } from "./options.ts";
import { enabledRoles, ROLE_NAMES, roleModel, type RoleName } from "./roles.ts";

const execFileAsync = promisify(execFile);

export const COMMAND_NAME = "fusion-model";
export const OVERRIDES_STORAGE_KEY = "fusion:overrides";

export interface ModelOverrides {
  roles: Partial<Record<RoleName, ModelRef>>;
}

export interface AvailableModel {
  providerID: string;
  id: string;
  variants?: ReadonlyArray<{ id: string }>;
}

export interface StorageLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export type ParsedCommand =
  | { action: "show" }
  | { action: "reset"; target?: RoleName }
  | { action: "set"; target: RoleName; model: string; save: boolean };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function emptyOverrides(): ModelOverrides {
  return { roles: {} };
}

export function formatModelRef(model?: ModelRef): string {
  if (!model) return "(session default)";
  return `${model.providerID}/${model.id}${model.variant ? `#${model.variant}` : ""}`;
}

export function normalizeOverrides(raw: unknown): ModelOverrides {
  const out = emptyOverrides();
  if (!isRecord(raw)) return out;
  if (isRecord(raw.roles)) {
    for (const role of ROLE_NAMES) {
      const ref = raw.roles[role];
      if (isRecord(ref) && typeof ref.providerID === "string" && typeof ref.id === "string") {
        out.roles[role] = {
          providerID: ref.providerID,
          id: ref.id,
          ...(typeof ref.variant === "string" && ref.variant ? { variant: ref.variant } : {}),
        };
      }
    }
  }
  return out;
}

export async function loadOverrides(storage?: StorageLike): Promise<ModelOverrides> {
  if (!storage) return emptyOverrides();
  try {
    return normalizeOverrides(await storage.get(OVERRIDES_STORAGE_KEY));
  } catch {
    return emptyOverrides();
  }
}

export async function saveOverrides(storage: StorageLike | undefined, overrides: ModelOverrides): Promise<void> {
  if (!storage) return;
  try {
    await storage.set(OVERRIDES_STORAGE_KEY, overrides);
  } catch {
    // Non-fatal: in-memory override still applies for the running server.
  }
}

export function effectiveRoleModel(
  role: RoleName,
  options: FusionOptions,
  overrides: ModelOverrides,
): { model?: ModelRef; source: "override" | "config" } {
  const override = overrides.roles[role];
  return override ? { model: override, source: "override" } : { model: roleModel(role, options), source: "config" };
}

function validateTarget(raw: string, activeRoles: readonly RoleName[]): RoleName {
  if (activeRoles.includes(raw as RoleName)) return raw as RoleName;
  throw new Error(`Unknown target "${raw}". Valid targets: ${activeRoles.join(", ")}.`);
}

export function parseFusionModelArgs(rawText: string, activeRoles: readonly RoleName[]): ParsedCommand {
  const tokens = rawText.trim().split(/\s+/).filter(Boolean);
  let save = false;
  const positional: string[] = [];
  for (const token of tokens) {
    if (token === "--save") save = true;
    else positional.push(token);
  }
  const usage =
    "Usage: /fusion-model [show | [set] <role> <model[#variant]> [--save] | reset [role]]";

  if (positional.length === 0 || (positional.length === 1 && (positional[0] === "show" || positional[0] === "list"))) {
    if (save) throw new Error(usage);
    return { action: "show" };
  }
  if (positional[0] === "reset") {
    if (save || positional.length > 2) throw new Error(usage);
    return { action: "reset", ...(positional[1] ? { target: validateTarget(positional[1], activeRoles) } : {}) };
  }
  if (positional[0] === "set") {
    if (positional.length !== 3) throw new Error(usage);
    return { action: "set", target: validateTarget(positional[1]!, activeRoles), model: positional[2]!, save };
  }
  if (positional.length === 2) {
    return { action: "set", target: validateTarget(positional[0]!, activeRoles), model: positional[1]!, save };
  }
  throw new Error(usage);
}

export function resolveModelInput(
  raw: string,
  available: readonly AvailableModel[],
  fallbackProviderID?: string,
): ModelRef {
  const trimmed = raw.trim();
  if (trimmed.includes("/")) {
    const parsed = parseModel(trimmed, "model");
    if (available.length > 0) {
      const match = available.find((m) => m.providerID === parsed.providerID && m.id === parsed.id);
      if (!match) throw new Error(`Model "${parsed.providerID}/${parsed.id}" is not in available models.`);
      if (parsed.variant && match.variants && match.variants.length > 0 && !match.variants.some((v) => v.id === parsed.variant)) {
        const valid = match.variants.map((v) => v.id).join(", ");
        throw new Error(`Variant "${parsed.variant}" is not valid for ${parsed.id} (${valid}).`);
      }
    }
    return parsed;
  }

  const [idPart, variant, extra] = trimmed.split("#");
  if (!idPart || extra !== undefined || variant === "") {
    throw new Error(`Invalid model "${raw}". Expected "model[#variant]" or "provider/model[#variant]".`);
  }

  if (available.length > 0) {
    const matches = available.filter((m) => m.id === idPart);
    if (matches.length === 0) {
      throw new Error(`Model "${idPart}" not found in available models.`);
    }
    if (matches.length > 1) {
      const choices = matches.map((m) => `${m.providerID}/${m.id}`).join(", ");
      throw new Error(`Model "${idPart}" matches multiple providers (${choices}); specify provider/model.`);
    }
    const match = matches[0]!;
    if (variant && match.variants && match.variants.length > 0 && !match.variants.some((v) => v.id === variant)) {
      const valid = match.variants.map((v) => v.id).join(", ");
      throw new Error(`Variant "${variant}" is not valid for ${match.id} (${valid}).`);
    }
    return { providerID: match.providerID, id: match.id, ...(variant ? { variant } : {}) };
  }

  if (!fallbackProviderID) {
    throw new Error(`Cannot resolve short model "${raw}" without available model list; use "provider/model[#variant]".`);
  }
  return { providerID: fallbackProviderID, id: idPart, ...(variant ? { variant } : {}) };
}

export function formatStatus(options: FusionOptions, overrides: ModelOverrides): string {
  const lines = ["Fusion models:"];
  for (const role of enabledRoles(options)) {
    const { model, source } = effectiveRoleModel(role, options, overrides);
    lines.push(`  ${role}: ${formatModelRef(model)} [${source}]`);
  }
  lines.push("Usage: /fusion-model <role> <model[#variant]> [--save] | reset [role]");
  return lines.join("\n");
}

export type PersistFn = (target: RoleName, model: ModelRef) => Promise<string>;

export async function persistWithAgentRouting(target: RoleName, model: ModelRef): Promise<string> {
  if (!model.variant) {
    return "Runtime override applied (--save requires #variant to persist via agent-routing).";
  }
  const args = ["set-role", target, `${model.providerID}/${model.id}#${model.variant}`, "--sync"];
  try {
    const { stdout } = await execFileAsync("agent-routing", args, { timeout: 10_000 });
    return stdout.trim() || `Saved ${target} via agent-routing.`;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") return "Runtime override applied (agent-routing CLI not found; not persisted to disk).";
    const detail = (err.stderr || err.message || String(error)).trim().split("\n")[0];
    return `Runtime override applied, but --save failed: ${detail}`;
  }
}

export interface CommandDeps {
  options: FusionOptions;
  overrides: ModelOverrides;
  storage?: StorageLike;
  listModels: () => Promise<readonly AvailableModel[]>;
  reloadAgents: () => Promise<void>;
  persist?: PersistFn;
}

export async function runFusionModelCommand(rawText: string, deps: CommandDeps): Promise<string> {
  const activeRoles = enabledRoles(deps.options);
  const cmd = parseFusionModelArgs(rawText, activeRoles);

  if (cmd.action === "show") {
    return formatStatus(deps.options, deps.overrides);
  }

  if (cmd.action === "reset") {
    if (!cmd.target) {
      deps.overrides.roles = {};
    } else {
      delete deps.overrides.roles[cmd.target];
    }
    await saveOverrides(deps.storage, deps.overrides);
    await deps.reloadAgents();
    return cmd.target
      ? `Cleared Fusion override for ${cmd.target}.\n${formatStatus(deps.options, deps.overrides)}`
      : `Cleared all Fusion overrides.\n${formatStatus(deps.options, deps.overrides)}`;
  }

  const available = await deps.listModels().catch(() => [] as readonly AvailableModel[]);
  const fallbackProvider = effectiveRoleModel(cmd.target, deps.options, deps.overrides).model?.providerID;
  const resolved = resolveModelInput(cmd.model, available, fallbackProvider);

  deps.overrides.roles[cmd.target] = resolved;

  await saveOverrides(deps.storage, deps.overrides);
  await deps.reloadAgents();

  let note = "";
  if (cmd.save) {
    const persist = deps.persist ?? persistWithAgentRouting;
    note = `\n${await persist(cmd.target, resolved)}`;
  }
  return `Set Fusion ${cmd.target} -> ${formatModelRef(resolved)}${note}`;
}
