# opencode-fusion-mode

Fusion mode for [OpenCode 2](https://opencode.ai). Your session's agent becomes the **lead**. It does connected work itself, and decides from the job when help is worth it: parallel subagents for parts that really are separate, a second model to check plans and risky changes, and a cheap reader for wide code tracing. There is one mode and nothing to switch.

## Quick start

```sh
opencode plugin add opencode-fusion-mode
```

Or add it to `opencode.json(c)`:

```jsonc
{
  "plugins": ["opencode-fusion-mode"]
}
```

To install straight from GitHub instead, use `github:lemon07r/opencode-fusion-mode` (add `#<commit>` to pin a version).

That's it. With no options, the helpers run on the lead's own model. The reviewer is worth more on a strong model from a different vendor, and `explore` does fine on a cheap one:

```jsonc
{
  "plugins": [
    {
      "package": "opencode-fusion-mode",
      "options": {
        "roles": {
          "reviewer": { "model": "openai/gpt-5#high" },
          "explore": { "model": "google/gemini-2.5-flash" }
        }
      }
    }
  ]
}
```

Models use OpenCode's `provider/model#variant` form. Run `opencode models` to see yours.

## How the lead works

| The job | What the lead does |
| --- | --- |
| One connected change, small or large | Does it itself. A helper starts cold and rereads what the lead already knows. |
| Parts that don't share files, such as several repositories or pull requests | Starts a `general` subagent for each part and works on the hardest one meanwhile. |
| A plan for long or costly work | Has `reviewer` compare it with your request first. |
| A finished change that is large or touches money, access, data, or deployment | Has `reviewer` check it once. |
| Two failed fixes for the same problem | Gives `reviewer` the evidence and asks what it is missing. |
| A question that spans many files | Sends `explore` one bounded question. |

| Agent | Comes from | Tools |
| --- | --- | --- |
| `reviewer` | this plugin | read, glob, grep |
| `explore` | this plugin, replacing OpenCode's built-in | read, glob, grep |
| `general` | OpenCode, unchanged, on the lead's model | all |

`reviewer` and `explore` can't start subagents or ask you questions. They may read the scratch directory, where the lead saves plans, diffs, and command output for them.

## What the plugin adds

- **The `reviewer` and `explore` agents**, with short prompts, permissions, and step limits.
- **Lead guidance**: a system section of about 650 words for top-level `build` and `plan` sessions. Subagents never see it. The text depends only on your options, so it stays in the prompt cache. Session generation requests (`session.generate`, used by plugins that ask questions about the live session, such as cache-reusing compaction) get the same section, so they reuse that cache too.
- **A `fusion` skill** for bigger jobs: choosing the parts, writing briefs, running several subagents at once, joining the results, and recovery. The lead loads it only when it needs it.
- **`/fusion-model` command**: show or override the helpers' models inside OpenCode without editing config files or spending tokens (`/fusion-model show`, `/fusion-model reviewer <model[#variant]> [--save]`, `/fusion-model reset [role]`).
- **A step-limit fix.** When an agent reaches its `steps` limit, OpenCode ends the request with an assistant message asking for a summary. Gemini and current Claude models reject that with a 400 error, so the subagent fails and its work is lost. The plugin moves that message to the user role, so it returns its summary instead.

## Options

```jsonc
{
  "package": "opencode-fusion-mode",
  "options": {
    // Per-helper settings. Without a model, a helper runs on the lead's.
    "roles": {
      "reviewer": { "model": "provider/model#high", "steps": 60 },
      "explore": { "disabled": true }
    },

    // Agents that get the lead guidance. Default: ["build", "plan"].
    "leadAgents": ["build", "plan"],

    // Shell permission patterns and skill IDs for explore and reviewer.
    // Both default to []: no shell commands or skills.
    "readOnlyCommands": [],
    "readOnlySkills": [],

    // Where the lead saves diffs and command output for helpers without a shell.
    // Default: <system temp dir>/opencode-fusion. Absolute or ~/ paths.
    "scratchDir": "~/scratch/opencode",

    // Set to false to leave OpenCode's step-limit request unchanged.
    "stepCapFix": true
  }
}
```

A disabled role is not added, and the guidance leaves it out; disabling `explore` leaves OpenCode's built-in agent unchanged. Unknown role names are errors, so a typo doesn't silently do nothing.

To run `general` on another model, set it in OpenCode's own config: `"agents": { "general": { "model": "provider/model" } }`.

### Upgrading from 0.4

The `strategy` option, the model tiers, and the `sidekick`, `scout`, `worker`, `verifier`, and light `general` lanes are gone. An old config still loads: their settings are ignored, and `models.medium` is still the default model for `explore` and `reviewer`.

The three strategies were one decision, who builds, fixed in advance for every job. In our tests, handing one connected build to a second agent cost more and scored no better when that agent wasn't cheaper than the lead. Separate parts are different, and the lead can tell the two apart.

### Read-only command and skill access

`readOnlyCommands` allows shell permission patterns only for `explore` and `reviewer`; `readOnlySkills` lets them load the listed skill IDs. Both take arrays of non-empty strings and default to `[]`. The `fusion` skill stays denied to both. Install any skills you list separately.

For example, to give them access to the Vera code-search CLI and its installed skill:

```jsonc
{
  "plugins": [
    {
      "package": "opencode-fusion-mode",
      "options": {
        "readOnlyCommands": [
          "vera search *",
          "vera grep *",
          "vera structural *",
          "vera references *",
          "vera overview *",
          "vera explain-path *",
          "vera stats *",
          "vera update *"
        ],
        "readOnlySkills": ["vera"]
      }
    }
  ]
}
```

These patterns go through [OpenCode's shell scanner](https://opencode.ai/docs/permissions) per subcommand: each subcommand in a compound command must be allowed. A pattern ending in ` *` also matches the bare command, so `vera overview *` permits `vera overview`. Keep the list to commands and flags you trust for read-only work; allowing a command does not make it read-only (the example's `vera update` refreshes the search index). Unlisted commands and skills stay denied unless your own agent permissions override them. The lead is told to save other command output to a file.

### Overriding a helper

Your own `agents` config is applied after the plugin and wins field by field; permission rules you add are appended after the plugin's. For example, this gives `explore` more steps and the reviewer its own model:

```jsonc
{
  "agents": {
    "explore": { "steps": 80 },
    "reviewer": { "model": "anthropic/claude-sonnet-4-5" }
  }
}
```

If you grant a helper shell patterns such as `git diff*`, remember that wildcards also match flags like `--output=<file>`, so they are not a read-only boundary.

### Slash shortcuts

OpenCode's own `commands` config can launch a helper directly:

```jsonc
{
  "commands": {
    "review": { "agent": "reviewer", "subagent": true, "template": "Review this scope and report actionable defects only:\n\n$ARGUMENTS" }
  }
}
```

## Compatibility

- Requires OpenCode 2.0.26 or newer. The plugin creates the reviewer through the agent transform (`editor.update` on a new ID), which OpenCode 2.0.26 supports but does not document. If a future release changes that, it won't appear; please open an issue.
- If another plugin or your config already defines a `fusion` skill, yours is kept.

## Development

```sh
bun install
bun run validate      # type check and tests
bun run pack:inspect  # list the files npm would publish
```

To try a local checkout, point a project at it: `"plugins": ["/path/to/opencode-fusion-mode"]`.

### Releasing

Bump `version` in `package.json`, add a `CHANGELOG.md` entry, and merge to `main`. Then push a matching tag:

```sh
git tag v0.1.2 && git push origin v0.1.2
```

The Release workflow checks that the tag matches `package.json`, runs the checks, publishes to npm through trusted publishing (with provenance), and creates the GitHub release from the changelog entry.

## Credits

The plugin began from the Fusion mode in [shariq-pi-extensions](https://github.com/shariqriazz/shariq-pi-extensions) for the Pi coding agent.

## License

MIT
