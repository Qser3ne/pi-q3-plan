# pi-q3-plan

Codex-faithful Plan Mode extension for [Pi](https://pi.dev).

## Features

- **`Shift+Tab`** toggles directly between **Default** and **Plan** mode (preserving typed editor text) and displays `(Plan mode)` right before the model indicator in the footer, e.g. `(Plan mode) (google-ai-ultra) gemini-4-neon • high`.
- **`Shift+Up` / `Shift+Down`** steps the model thinking level up or down across supported levels.
- **Zero runtime tool blocking**: Plan mode is purely collaboration-mode prompt-driven (`<collaboration_mode>` section diff), keeping tool schemas cache-stable and exploration unrestricted.
- **Inline `<proposed_plan>` card rendering**: Displays `<proposed_plan>...</proposed_plan>` blocks cleanly as a framed **Proposed Plan** section in the transcript without altering stored messages or LLM context.
- **Codex 3-choice approval sheet** (`Implement this plan?`):
  1. `Yes, implement this plan` — Switch to Default and start coding in the current session
  2. `Yes, clear context and implement` — Open a fresh session in Default mode with the approved plan
  3. `No, stay in Plan mode` — Continue planning with the model
- **Automatic `.md` plan persistence**: Whenever a complete `<proposed_plan>` is produced, it is automatically saved as a timestamped Markdown file under `~/.pi/agent/plans/` (configurable via `planDir`), displayed in the approval sheet, and referenced during fresh-session handoffs.
- **Optional independent Plan thinking level** (`~/.pi/agent/pi-q3-plan.json`), automatically applied on entering Plan mode and restored on exit.

## Installation

> **Note:** Remove or disable other `/plan` extensions (such as `@narumitw/pi-plan-mode`) before enabling `pi-q3-plan` to avoid `/plan` command conflicts.

Install via Pi:

```bash
pi install git:github.com/Qser3ne/pi-q3-plan
```

Or test locally without installing:

```bash
pi -e ./pi-q3-plan
```

## Usage

| Action | Shortcut / Command |
| --- | --- |
| Toggle Plan / Default mode | `Shift+Tab` or `/plan` |
| Enter Plan mode and send a prompt | `/plan <prompt>` |
| Increase / decrease thinking level | `Shift+Up` / `Shift+Down` |
| Configure Plan mode thinking level | `/plan thinking [inherit\|off\|minimal\|low\|medium\|high\|xhigh\|max]` |
| Start new sessions in Plan mode | `pi --plan` |

### Configuration

`~/.pi/agent/pi-q3-plan.json`:

```json
{
  "planThinkingLevel": "inherit",
  "planDir": "~/.pi/agent/plans"
}
```

- `planThinkingLevel`: Set to any supported level (for example `"high"`) to automatically switch thinking effort when entering Plan mode and restore the previous level when exiting. Defaults to `"inherit"`.
- `planDir`: Optional directory for saved `.md` plan documents (supports `~/` and project-relative paths such as `.pi/plans`). Defaults to `~/.pi/agent/plans`. Each proposed plan is saved as `<YYYY-MM-DD_HH-mm-ss>-<slug>.md` without overwriting prior revisions.

### Prompt Files

Collaboration-mode prompts are stored as standalone Markdown files and loaded dynamically on each turn (edits take effect immediately without reloading):

- Built-in defaults:
  - `prompts/plan.md` — Plan mode prompt
  - `prompts/default.md` — Default mode exit prompt
- Optional user overrides (preserved across `pi update`):
  - `~/.pi/agent/pi-q3-plan/plan.md`
  - `~/.pi/agent/pi-q3-plan/default.md`

## Development

```bash
npm run typecheck
npm test
```
