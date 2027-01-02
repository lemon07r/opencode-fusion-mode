# AGENTS.md

An OpenCode 2 plugin. The README explains what it does and why; `src/index.ts` registers everything.

- Run `bun run validate` before every commit. For functional changes, bump `version` and add a `CHANGELOG.md` entry.
- `src/guidance.ts` is sent with every lead request, and `skills/fusion/SKILL.md` only when a big job loads it. Put rare detail in the skill. Every sentence in the guidance costs tokens in every session, so replace rather than add, and have evidence from real or test sessions for a change.
- The guidance must depend only on plugin options. Anything that varies between requests breaks the prompt cache.
- `context` and `generate` must add the same system text, or cache-reusing compaction loses its cache.
- Import only types from `@opencode/plugin`; it is never a runtime dependency.
- Old configs must keep loading: retired roles and options are ignored, and unknown role names are errors.
- After an OpenCode upgrade, raise `@opencode/plugin` in `devDependencies`, validate, and check in a live session that `reviewer` and `explore` exist. The plugin creates the reviewer through an undocumented use of the agent transform.
