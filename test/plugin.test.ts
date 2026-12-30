import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import plugin, { readSkill, SKILL_ID } from "../src/index.ts";
import { leadGuidance } from "../src/guidance.ts";
import {
  effectiveRoleModel,
  emptyOverrides,
  parseFusionModelArgs,
  resolveModelInput,
  runFusionModelCommand,
} from "../src/model-command.ts";
import { STRATEGIES, parseModel, readOptions } from "../src/options.ts";
import { enabledRoles, applyRole, loadPrompt, ROLE_NAMES, rolePermissions, type AgentDraft } from "../src/roles.ts";
import { reroleTrailingPrefill } from "../src/step-cap.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const opts = (raw: unknown = {}) => readOptions(raw, ROLE_NAMES);

test("parseModel splits provider, model, and variant", () => {
  assert.deepEqual(parseModel("openai/gpt-5#high", "m"), { providerID: "openai", id: "gpt-5", variant: "high" });
  assert.deepEqual(parseModel("openrouter/google/gemini-2.5-flash", "m"), { providerID: "openrouter", id: "google/gemini-2.5-flash" });
  for (const bad of ["gpt-5", "/gpt-5", "openai/", "a/b#c#d", "a/b#", 5]) assert.throws(() => parseModel(bad, "m"));
});

test("readOptions defaults: no tiers, build and plan lead, temp scratch dir, step-cap fix on", () => {
  const o = opts(undefined);
  assert.deepEqual(o.models, {});
  assert.deepEqual(o.leadAgents, ["build", "plan"]);
  assert.equal(o.scratchDir, join(tmpdir(), "opencode-fusion"));
  assert.equal(o.stepCapFix, true);
  assert.deepEqual(o.readOnlyCommands, []);
  assert.deepEqual(o.readOnlySkills, []);
});

test("read-only access options require arrays of non-empty strings", () => {
  for (const key of ["readOnlyCommands", "readOnlySkills"] as const) {
    for (const value of [null, "search *", {}, 1, [1], [null], [""], ["   "], ["valid", false]]) {
      assert.throws(() => opts({ [key]: value }), new RegExp(`${key} must be a list of non-empty strings`));
    }
    assert.deepEqual(opts({ [key]: [] })[key], []);
    assert.deepEqual(opts({ [key]: ["search *", "index"] })[key], ["search *", "index"]);
  }
});

test("readOptions rejects typos instead of ignoring them", () => {
  assert.throws(() => opts({ models: { heavy: "a/b" } }), /not a tier/);
  assert.throws(() => opts({ roles: { sidekik: {} } }), /not a Fusion role/);
  assert.throws(() => opts({ roles: { sidekick: { steps: 0 } } }), /positive integer/);
  assert.throws(() => opts({ scratchDir: "relative/dir" }), /absolute/);
  assert.throws(() => opts({ leadAgents: "build" }), /list/);
  assert.throws(() => opts({ roles: { scout: { disabled: "true" } } }), /true or false/);
  assert.throws(() => opts({ stepCapFix: "false" }), /true or false/);
});

test("model precedence: role override, then tier, then inherit", () => {
  const o = opts({ models: { light: "p/light", medium: "p/medium#high" }, roles: { reviewer: { model: "q/review" } } });
  const draft = (role: (typeof ROLE_NAMES)[number]) => {
    const a: AgentDraft = {};
    applyRole(a, role, o, "prompt");
    return a;
  };
  assert.deepEqual(draft("worker").model, { providerID: "p", id: "light" });
  assert.deepEqual(draft("sidekick").model, { providerID: "p", id: "medium", variant: "high" });
  assert.deepEqual(draft("reviewer").model, { providerID: "q", id: "review" });
  const none: AgentDraft = {};
  applyRole(none, "sidekick", opts(), "prompt");
  assert.equal(none.model, undefined);
});

test("applyRole appends rules after existing ones and sets steps and mode", () => {
  const a: AgentDraft = { permissions: [{ action: "*", resource: "*", effect: "allow" }] };
  applyRole(a, "explore", opts({ roles: { explore: { steps: 12 } } }), "p");
  assert.equal(a.mode, "subagent");
  assert.equal(a.steps, 12);
  assert.deepEqual(a.permissions![0], { action: "*", resource: "*", effect: "allow" });
  assert.deepEqual(a.permissions![1], { action: "*", resource: "*", effect: "deny" });
});

/** Last matching rule wins, as in OpenCode. */
const decide = (rules: ReturnType<typeof rolePermissions>, action: string, resource = "x") => {
  const glob = (pattern: string, value: string): boolean =>
    (pattern.endsWith(" *") && pattern.slice(0, -2) === value) ||
    new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(value);
  let effect = "allow";
  for (const r of rules) if (glob(r.action, action) && glob(r.resource, resource)) effect = r.effect;
  return effect;
};

test("read-only lanes cannot edit or run commands; verifier can run commands but not edit", () => {
  for (const role of ["explore", "reviewer", "scout"] as const) {
    const rules = rolePermissions(role, opts({ scratchDir: "/scratch" }));
    assert.equal(decide(rules, "edit"), "deny", role);
    assert.equal(decide(rules, "shell"), "deny", role);
    assert.equal(decide(rules, "skill", "code-search"), "deny", role);
    assert.equal(decide(rules, "read"), "allow", role);
    assert.equal(decide(rules, "read", "app/.env"), "ask", role);
    assert.equal(decide(rules, "external_directory", "/scratch/review.diff"), "allow", role);
    assert.equal(decide(rules, "external_directory", "/etc/passwd"), "ask", role);
  }
  const verifier = rolePermissions("verifier", opts({ scratchDir: "/scratch" }));
  assert.equal(decide(verifier, "shell"), "allow");
  assert.equal(decide(verifier, "edit"), "deny");
  assert.equal(decide(rolePermissions("scout", opts()), "webfetch"), "allow");
  for (const role of ROLE_NAMES) {
    const rules = rolePermissions(role, opts());
    assert.equal(decide(rules, "subagent"), "deny", role);
    assert.equal(decide(rules, "question"), "deny", role);
    assert.equal(decide(rules, "skill", "fusion"), "deny", role);
  }
});

test("read-only allowlists follow the deny rule and keep unrelated access denied", () => {
  const o = opts({ readOnlyCommands: ["search overview *", "search query *"], readOnlySkills: ["code-search", "fusion"] });
  for (const role of ["explore", "reviewer", "scout"] as const) {
    const rules = rolePermissions(role, o);
    assert.deepEqual(rules[0], { action: "*", resource: "*", effect: "deny" });
    for (const [action, resources] of [["shell", o.readOnlyCommands], ["skill", o.readOnlySkills]] as const) {
      for (const resource of resources) {
        assert.ok(rules.findIndex((r) => r.action === action && r.resource === resource && r.effect === "allow") > 0);
      }
    }
    assert.equal(decide(rules, "shell", "search overview"), "allow", role);
    assert.equal(decide(rules, "shell", "search query symbol"), "allow", role);
    // OpenCode scans compound commands separately; neither unlisted subcommand is allowed.
    for (const command of ["ls", "touch file", "search delete index"]) {
      assert.equal(decide(rules, "shell", command), "deny", role);
    }
    assert.equal(decide(rules, "skill", "code-search"), "allow", role);
    assert.equal(decide(rules, "skill", "other"), "deny", role);
    assert.equal(decide(rules, "skill", "fusion"), "deny", role);
    assert.equal(decide(rules, "edit"), "deny", role);
    assert.equal(decide(rules, "subagent"), "deny", role);
    assert.equal(decide(rules, "question"), "deny", role);
    assert.equal(decide(rules, "read", "app/.env"), "ask", role);
    assert.equal(decide(rules, "read", "app/.env.example"), "allow", role);
    assert.equal(decide(rules, "external_directory", "/other"), "ask", role);
  }
  for (const role of ["sidekick", "general", "worker", "verifier"] as const) {
    assert.deepEqual(rolePermissions(role, o), rolePermissions(role, opts()), role);
  }
});

test("command and skill allowlists work independently", () => {
  const commands = rolePermissions("explore", opts({ readOnlyCommands: ["search overview *"] }));
  assert.equal(decide(commands, "shell", "search overview"), "allow");
  assert.equal(decide(commands, "skill", "code-search"), "deny");
  const skills = rolePermissions("explore", opts({ readOnlySkills: ["code-search"] }));
  assert.equal(decide(skills, "shell", "search overview"), "deny");
  assert.equal(decide(skills, "skill", "code-search"), "allow");
});

test("lane prompts are byte-identical by default and append only configured commands", () => {
  const o = opts({ readOnlyCommands: ["search overview *", "search query *"], readOnlySkills: ["code-search"] });
  for (const role of ROLE_NAMES) {
    const prompt = loadPrompt(role);
    for (const defaults of [opts(), opts({ readOnlyCommands: [] }), opts({ readOnlySkills: ["code-search"] })]) {
      const agent: AgentDraft = {};
      applyRole(agent, role, defaults, prompt);
      assert.equal(agent.system, prompt, role);
    }
    const agent: AgentDraft = {};
    applyRole(agent, role, o, prompt);
    assert.equal(agent.system, ["explore", "reviewer", "scout"].includes(role)
      ? `${prompt}\n\nException to the no-shell rule above: you may run only these shell commands: \`search overview *\`, \`search query *\`. Anything else is denied; don't chain other commands.`
      : prompt, role);
  }
});

test("every role has a non-empty prompt with a RESULT line", () => {
  for (const role of ROLE_NAMES) assert.match(loadPrompt(role), /RESULT: /, role);
});

test("lead guidance names the scratch dir and drops disabled lanes", () => {
  const full = leadGuidance(opts({ scratchDir: "/work/scratch" }));
  assert.match(full, /`\/work\/scratch`/);
  assert.match(full, /`sidekick`/);
  assert.match(full, /cheap to check/);
  assert.match(full, /cannot run commands: save diffs or command output under `\/work\/scratch` and pass the path/);
  const lean = leadGuidance(opts({ roles: { sidekick: { disabled: true }, worker: { disabled: true }, general: { disabled: true }, explore: { disabled: true }, scout: { disabled: true }, reviewer: { disabled: true } } }));
  assert.doesNotMatch(lean, /sidekick|cheap to check|cannot run commands/);
  assert.match(lean, /`verifier` runs named checks/);
  });

test("lead guidance describes configured commands deterministically and omits disabled lanes", () => {
  const o = opts({ scratchDir: "/work/scratch", readOnlyCommands: ["search overview *", "search query *"], roles: { scout: { disabled: true } } });
  const text = leadGuidance(o);
  assert.equal(text, leadGuidance(o));
  assert.match(text, /`explore` and `reviewer` can run only these shell commands: `search overview \*`, `search query \*`/);
  assert.match(text, /For anything else, save diffs or command output under `\/work\/scratch` and pass the path/);
  assert.doesNotMatch(text, /cannot run commands|`scout`/);
  assert.equal(leadGuidance(opts({ readOnlySkills: ["code-search"] })), leadGuidance(opts()));
});

test("reroleTrailingPrefill moves only a trailing text-only assistant turn", () => {
  const prefill = [{ role: "user", content: [{ type: "text", text: "go" }] }, { role: "assistant", content: [{ type: "text", text: "MAX STEPS" }] }];
  assert.equal(reroleTrailingPrefill(prefill), true);
  assert.equal(prefill[1].role, "user");
  const toolCall = [{ role: "assistant", content: [{ type: "tool-call", id: "1" }] }];
  assert.equal(reroleTrailingPrefill(toolCall), false);
  const toolResult = [{ role: "assistant", content: [{ type: "text", text: "x" }] }, { role: "tool", content: [] }];
  assert.equal(reroleTrailingPrefill(toolResult), false);
  assert.equal(reroleTrailingPrefill([]), false);
  assert.equal(reroleTrailingPrefill([{ role: "assistant", content: [] }]), false);
});

test("readSkill parses frontmatter", () => {
  const { description, content } = readSkill(readFileSync(join(ROOT, "skills/fusion/SKILL.md"), "utf8"));
  assert.match(description, /^Procedure for splitting work/);
  assert.match(content, /^# Fusion/);
});

function fakeContext(options: unknown, sessions: Record<string, { parentID?: string }>) {
  const agents = new Map<string, Record<string, unknown>>([["general", { id: "general", permissions: [] }]]);
  const skills = new Map<string, unknown>();
  const hooks: Record<string, (event: any) => Promise<void> | void> = {};
  const ctx = {
    options,
    agent: {
      transform: async (fn: (editor: any) => void) =>
        fn({
          get: (id: string) => agents.get(id),
          update: (id: string, f: (a: any) => void) => {
            const a = agents.get(id) ?? { id, permissions: [] };
            agents.set(id, a);
            f(a);
          },
        }),
    },
    skill: { transform: async (fn: (editor: any) => void) => fn({ get: (id: string) => skills.get(id), add: (s: any) => skills.set(s.id, s) }) },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => {
        if (!(sessionID in sessions)) throw new Error("missing");
        return sessions[sessionID];
      },
      hook: async (name: string, fn: (event: any) => void) => {
        hooks[name] = fn;
      },
    },
  };
  return { ctx, agents, skills, hooks };
}

const contextEvent = (agent: string, sessionID: string, last = { role: "user", content: [{ type: "text", text: "hi" }] }) => ({
  agent,
  sessionID,
  system: [] as { type: string; text: string }[],
  messages: [last],
});

test("plugin registers lanes and the skill, and guides only top-level lead sessions", async () => {
  const { ctx, agents, skills, hooks } = fakeContext({ models: { light: "p/l" }, roles: { scout: { disabled: true } } }, {
    top: {},
    child: { parentID: "top" },
  });
  await plugin.setup(ctx as never);
  assert.deepEqual([...agents.keys()].sort(), ["explore", "general", "reviewer", "sidekick", "verifier", "worker"]);
  assert.deepEqual((agents.get("worker") as AgentDraft).model, { providerID: "p", id: "l" });
  assert.ok(skills.has(SKILL_ID));

  const lead = contextEvent("build", "top");
  await hooks.context(lead);
  assert.equal(lead.system.length, 1);
  assert.match(lead.system[0].text, /^# Fusion mode/);
  const generated = contextEvent("build", "top");
  await hooks.generate(generated);
  assert.deepEqual(generated.system, lead.system, "session generation keeps the agent request's system prompt");

  for (const [agent, sessionID] of [["build", "child"], ["sidekick", "top"], ["build", "unknown"]]) {
    const event = contextEvent(agent, sessionID);
    await hooks.context(event);
    assert.equal(event.system.length, 0, `${agent}/${sessionID}`);
    const generated = contextEvent(agent, sessionID);
    await hooks.generate(generated);
    assert.equal(generated.system.length, 0, `generate ${agent}/${sessionID}`);
  }
});

test("plugin step-cap fix can be turned off", async () => {
  for (const stepCapFix of [true, false]) {
    const { ctx, hooks } = fakeContext({ stepCapFix }, { s: { parentID: "p" } });
    await plugin.setup(ctx as never);
    const event = contextEvent("worker", "s", { role: "assistant", content: [{ type: "text", text: "MAX" }] });
    await hooks.context(event);
    assert.equal(event.messages[0].role, stepCapFix ? "user" : "assistant");
  }
});

test("plugin wires read-only options into agent transforms and cached lead guidance", async () => {
  const options = { readOnlyCommands: ["search overview *"], readOnlySkills: ["code-search"] };
  const { ctx, agents, hooks } = fakeContext(options, { top: {} });
  await plugin.setup(ctx as never);
  for (const role of ["explore", "reviewer", "scout"]) {
    const agent = agents.get(role) as AgentDraft;
    assert.match(agent.system!, /you may run only these shell commands: `search overview \*`/);
    assert.equal(decide(agent.permissions!, "shell", "search overview"), "allow");
    assert.equal(decide(agent.permissions!, "shell", "ls"), "deny");
    assert.equal(decide(agent.permissions!, "skill", "code-search"), "allow");
  }
  for (const hook of ["context", "generate"]) {
    const event = contextEvent("build", "top");
    await hooks[hook](event);
    assert.equal(event.system[0].text, leadGuidance(opts(options)));
  }
});

test("published files contain nothing machine- or person-specific", () => {
  const banned = /\/home\/|\/Users\/|\.local\/tmp|cliproxy|lamim|lr7|claude-opus|gpt-6|gemini-3/i;
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  const files = ["src", "prompts", "skills"].flatMap((dir) => walk(join(ROOT, dir))).concat(["index.ts", "README.md", "CHANGELOG.md", "package.json"].map((name) => join(ROOT, name)));
  for (const file of files) assert.doesNotMatch(readFileSync(file, "utf8"), banned, file);
});

test("explore default step cap is 45 and readOnlySkills wildcard preserves fusion denial", () => {
  const agent: AgentDraft = {};
  applyRole(agent, "explore", opts({ readOnlySkills: ["*"] }), "prompt");
  assert.equal(agent.steps, 45);
  const perms = agent.permissions ?? [];
  const allowAllSkills = perms.findIndex((p) => p.action === "skill" && p.resource === "*" && p.effect === "allow");
  const denyFusion = perms.findIndex((p) => p.action === "skill" && p.resource === "fusion" && p.effect === "deny");
  assert.ok(allowAllSkills >= 0);
  assert.ok(denyFusion > allowAllSkills);
});

test("lead guidance stays compact for every strategy and includes grounding and quoted constraints", () => {
  for (const strategy of STRATEGIES.filter((name) => name !== "review")) {
    const text = leadGuidance(opts({ strategy }));
    assert.match(text, /the user's constraints quoted/, strategy);
    assert.match(text, /Read the code before answering detailed questions/, strategy);
    const words = text.split(/\s+/).length;
    assert.ok(words <= 360, `${strategy} guidance too long: ${words} words`);
  }
});

test("review strategy adds only the reviewer unless another lane is asked for", () => {
  const o = opts({ strategy: "review", roles: { sidekick: { steps: 10 } } });
  assert.deepEqual(enabledRoles(o), ["reviewer"]);
  const text = leadGuidance(o);
  assert.match(text, /even when your tests pass/);
  assert.doesNotMatch(text, /sidekick|scout|skill|Also available/);
  assert.match(text, /compare your plan with the user's request/);
  assert.ok(text.split(/\s+/).length <= 270, "a lone reviewer needs little guidance");
  const extra = opts({ strategy: "review", roles: { scout: { disabled: false } } });
  assert.deepEqual(enabledRoles(extra), ["reviewer", "scout"]);
  assert.throws(() => opts({ strategy: "review", roles: { reviewer: { disabled: true } } }), /needs the reviewer/);
  assert.match(leadGuidance(extra), /Also available, when it saves you work: `scout`/);
});

test("strategy decides who builds and is validated", () => {
  assert.equal(opts().strategy, "delegate");
  assert.throws(() => opts({ strategy: "cascde" }), /strategy must be one of delegate, cascade, review/);
  const delegate = leadGuidance(opts());
  assert.match(delegate, /hand the whole change, including its tests and checks, to `sidekick`/);
  const cascade = leadGuidance(opts({ strategy: "cascade" }));
  assert.match(cascade, /You do the work/);
  assert.doesNotMatch(cascade, /hand the whole change/);
  assert.match(cascade, /after two failed fixes/);
  const lean = leadGuidance(opts({ strategy: "cascade", roles: { sidekick: { disabled: true }, reviewer: { disabled: true } } }));
  assert.doesNotMatch(lean, /`sidekick`|`reviewer`/);
});

test("fusion-model command parses show, set, shorthand set, reset, and --save", () => {
  const active = ["sidekick", "explore"] as const;
  assert.deepEqual(parseFusionModelArgs("", active), { action: "show" });
  assert.deepEqual(parseFusionModelArgs("show", active), { action: "show" });
  assert.deepEqual(parseFusionModelArgs("sidekick gpt-6.2-sol#high", active), {
    action: "set",
    target: "sidekick",
    model: "gpt-6.2-sol#high",
    save: false,
  });
  assert.deepEqual(parseFusionModelArgs("set medium claude-haiku-5-5#medium --save", active), {
    action: "set",
    target: "medium",
    model: "claude-haiku-5-5#medium",
    save: true,
  });
  assert.deepEqual(parseFusionModelArgs("reset sidekick", active), { action: "reset", target: "sidekick" });
  assert.throws(() => parseFusionModelArgs("bogus gpt-6.2-sol", active), /Unknown target/);
});

test("resolveModelInput resolves short IDs uniquely and rejects unknown or ambiguous ones", () => {
  const catalog = [
    { providerID: "cliproxy", id: "gpt-6.2-sol", variants: [{ id: "medium" }, { id: "high" }] },
    { providerID: "openai", id: "shared-model" },
    { providerID: "azure", id: "shared-model" },
  ];
  assert.deepEqual(resolveModelInput("gpt-6.2-sol#high", catalog), {
    providerID: "cliproxy",
    id: "gpt-6.2-sol",
    variant: "high",
  });
  assert.throws(() => resolveModelInput("gpt-6.2-sol#bogus", catalog), /not valid/);
  assert.throws(() => resolveModelInput("shared-model", catalog), /multiple providers/);
  assert.throws(() => resolveModelInput("missing-model", catalog), /not found/);
});

test("runFusionModelCommand applies tier/role overrides with precedence, reloads agents, and resets", async () => {
  const options = opts({ models: { light: "p/haiku#low", medium: "p/sonnet#medium" } });
  const overrides = emptyOverrides();
  const stored = new Map<string, unknown>();
  let reloads = 0;
  let persisted: string | undefined;
  const deps = {
    options,
    overrides,
    storage: {
      get: async (k: string) => stored.get(k),
      set: async (k: string, v: unknown) => {
        stored.set(k, v);
      },
    },
    listModels: async () => [
      { providerID: "p", id: "haiku", variants: [{ id: "low" }, { id: "medium" }] },
      { providerID: "p", id: "sonnet", variants: [{ id: "medium" }, { id: "high" }] },
      { providerID: "p", id: "opus", variants: [{ id: "high" }] },
    ],
    reloadAgents: async () => {
      reloads++;
    },
    persist: async (target: string, model: { providerID: string; id: string; variant?: string }) => {
      persisted = `${target}=${model.providerID}/${model.id}#${model.variant ?? ""}`;
      return "persisted";
    },
  };

  await runFusionModelCommand("medium opus#high", deps);
  assert.equal(reloads, 1);
  assert.equal(effectiveRoleModel("sidekick", options, overrides).model?.id, "opus");
  assert.equal(effectiveRoleModel("explore", options, overrides).source, "tier-override");

  const setRoleOut = await runFusionModelCommand("sidekick sonnet#high --save", deps);
  assert.match(setRoleOut, /Set Fusion sidekick -> p\/sonnet#high/);
  assert.equal(persisted, "sidekick=p/sonnet#high");
  assert.equal(effectiveRoleModel("sidekick", options, overrides).model?.id, "sonnet");
  assert.equal(effectiveRoleModel("explore", options, overrides).model?.id, "opus");

  await runFusionModelCommand("reset sidekick", deps);
  assert.equal(effectiveRoleModel("sidekick", options, overrides).model?.id, "opus");

  await runFusionModelCommand("reset", deps);
  assert.equal(effectiveRoleModel("sidekick", options, overrides).model?.id, "sonnet");
  assert.equal(reloads, 4);
});

test("plugin registers fusion-model command, unwraps ModelListOutput.data, and reloads agents", async () => {
  const agents = new Map<string, AgentDraft>();
  const transforms: Array<(editor: { update: (id: string, cb: (a: AgentDraft) => void) => void }) => void> = [];
  const commands: Array<{ name: string; execute: (input: { sessionID: string; prompt: { text: string }; delivery: string }) => Promise<void> }> = [];
  let reloads = 0;
  const runTransforms = () => {
    agents.clear();
    for (const fn of transforms) {
      fn({
        update: (id, cb) => {
          const draft: AgentDraft = {};
          cb(draft);
          agents.set(id, draft);
        },
      });
    }
  };
  const mockCtx = {
    options: { models: { medium: "cliproxy/gpt-6.2-sol#high" } },
    agent: {
      transform: async (fn: (editor: { update: (id: string, cb: (a: AgentDraft) => void) => void }) => void) => {
        transforms.push(fn);
        runTransforms();
      },
      reload: async () => {
        reloads++;
        runTransforms();
      },
    },
    skill: { transform: async () => {} },
    command: {
      transform: async (fn: (editor: { add: (def: { name: string; execute: (input: { sessionID: string; prompt: { text: string }; delivery: string }) => Promise<void> }) => void }) => void) => {
        fn({ add: (def) => commands.push(def) });
      },
    },
    model: {
      list: async () => ({
        location: { directory: "/tmp" },
        data: [
          { providerID: "cliproxy", id: "gpt-6.2-sol", enabled: true, variants: [{ id: "high" }] },
          { providerID: "cliproxy", id: "claude-sonnet-5-5", enabled: true, variants: [{ id: "high" }] },
          { providerID: "cliproxy", id: "disabled-model", enabled: false, variants: [] },
        ],
      }),
    },
    session: { hook: async () => {}, get: async () => ({}) },
  };
  await plugin.setup(mockCtx as unknown as Parameters<typeof plugin.setup>[0]);
  const cmd = commands.find((c) => c.name === "fusion-model");
  assert.ok(cmd);
  await assert.rejects(
    () => cmd.execute({ sessionID: "s1", prompt: { text: "sidekick claude-sonnet-5-5#high" }, delivery: "steer" }),
    /Set Fusion sidekick -> cliproxy\/claude-sonnet-5-5#high/,
  );
  assert.equal(reloads, 1);
  assert.equal(agents.get("sidekick")?.model?.id, "claude-sonnet-5-5");
  await assert.rejects(
    () => cmd.execute({ sessionID: "s1", prompt: { text: "reset sidekick" }, delivery: "steer" }),
    /Cleared Fusion override for sidekick/,
  );
  assert.equal(agents.get("sidekick")?.model?.id, "gpt-6.2-sol");
  await assert.rejects(
    () => cmd.execute({ sessionID: "s1", prompt: { text: "sidekick disabled-model" }, delivery: "steer" }),
    /not found/,
  );
});
