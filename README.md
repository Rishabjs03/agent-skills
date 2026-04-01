# @anthropic-agents/agent-skills

> A skill system for AI agents — define reusable capabilities via SKILL.md files.

Extracted from a production AI coding agent. Skills let you extend agent capabilities with simple markdown files — no code required.

## Features

- 📝 **SKILL.md format** — define skills as markdown with frontmatter
- 📂 **Disk-based loading** — auto-discover skills from a directory
- 🔍 **Keyword search** — find relevant skills from large registries
- 📎 **Path-based activation** — trigger skills when specific files are touched
- 🔧 **Argument substitution** — parameterized skill prompts
- 🏗️ **System prompt builder** — generate skill documentation for the LLM

## Install

```bash
npm install @anthropic-agents/agent-skills
```

## Quick Start

### 1. Create a skill directory

```
.agent/skills/
└── commit/
    └── SKILL.md
```

### 2. Write SKILL.md

```markdown
---
name: "Smart Commit"
description: "Create a well-formatted git commit from staged changes"
when_to_use: "When the user asks to commit their changes"
argument-hint: "Optional commit message override"
allowed-tools: "bash,read_file"
---

Review the staged changes with `git diff --cached` and create a commit message following conventional commits format.

If the user provided a message: ${ARGUMENTS}
Otherwise, generate one from the diff.

Rules:
- Use conventional commit format (feat:, fix:, refactor:, etc.)
- First line under 72 characters
- Add body for non-trivial changes
```

### 3. Load and use skills

```typescript
import { SkillRegistry } from '@anthropic-agents/agent-skills';

const registry = new SkillRegistry();
await registry.loadFromDirectory('.agent/skills');

// List available skills
console.log(registry.list().map(s => `/${s.name}: ${s.description}`));

// Invoke a skill
const prompt = registry.invoke('commit', 'fix: resolve login bug');

// Search for skills
const matches = registry.search('git commit');

// Build system prompt section
const systemPrompt = registry.buildSystemPromptSection();
```

## Frontmatter Reference

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Display name |
| `description` | string | Short description for the LLM |
| `when_to_use` | string | When the model should invoke this skill |
| `argument-hint` | string | Hint text for arguments |
| `arguments` | string/list | Named argument placeholders |
| `allowed-tools` | string/list | Tools this skill can use |
| `model` | string | Optional model override |
| `user-invocable` | boolean | Whether users can invoke directly (default: true) |
| `paths` | string/list | File patterns that trigger this skill |

## Programmatic Skills

Register skills without files:

```typescript
registry.register({
  name: 'analyze',
  description: 'Analyze code quality and suggest improvements',
  content: 'Review the following code for quality issues...\n${ARGUMENTS}',
  source: 'bundled',
});
```

## License

MIT
