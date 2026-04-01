/**
 * @anthropic-agents/agent-skills
 *
 * A skill system for AI agents.
 * Define reusable, parameterized prompt-based capabilities loaded from
 * SKILL.md files on disk. Skills extend agent capabilities without
 * writing new tool code.
 *
 * Extracted from a production AI coding agent.
 */

import { readFile, readdir, stat } from "fs/promises";
import { join, basename, dirname } from "path";

// ─── Types ───────────────────────────────────────────────────────────

export interface SkillDefinition {
  /** Skill name (derived from directory name) */
  name: string;
  /** Human-readable display name */
  displayName?: string;
  /** Short description for the LLM */
  description: string;
  /** When the model should invoke this skill */
  whenToUse?: string;
  /** Hint text for skill arguments */
  argumentHint?: string;
  /** Named arguments the skill accepts */
  argumentNames?: string[];
  /** Tools this skill is allowed to use */
  allowedTools?: string[];
  /** Optional model override */
  model?: string;
  /** Whether users can invoke this skill directly */
  userInvocable?: boolean;
  /** Path patterns that trigger this skill */
  paths?: string[];
  /** The raw markdown content (prompt) */
  content: string;
  /** Directory containing the SKILL.md and supporting files */
  skillRoot?: string;
  /** Source of the skill */
  source: "disk" | "bundled" | "plugin" | "mcp";
}

export interface Skill {
  name: string;
  displayName: string;
  description: string;
  whenToUse?: string;
  argumentHint?: string;
  argumentNames: string[];
  allowedTools: string[];
  model?: string;
  userInvocable: boolean;
  paths?: string[];
  source: string;
  skillRoot?: string;

  /** Get the prompt content for this skill, with arguments substituted */
  getPrompt(args?: string): string;
}

export interface SkillFrontmatter {
  name?: string;
  description?: string;
  when_to_use?: string;
  "argument-hint"?: string;
  arguments?: string | string[];
  "allowed-tools"?: string | string[];
  model?: string;
  "user-invocable"?: boolean | string;
  paths?: string | string[];
  [key: string]: unknown;
}

// ─── Skill Registry ──────────────────────────────────────────────────

export class SkillRegistry {
  private skills: Map<string, Skill> = new Map();

  /**
   * Register a skill manually (bundled skills).
   */
  register(def: SkillDefinition): Skill {
    const skill = buildSkill(def);
    this.skills.set(skill.name, skill);
    return skill;
  }

  /**
   * Load all skills from a directory.
   * Expects: skillsDir/skill-name/SKILL.md
   */
  async loadFromDirectory(skillsDir: string): Promise<Skill[]> {
    const loaded: Skill[] = [];

    let entries;
    try {
      entries = await readdir(skillsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const skillDirPath = join(skillsDir, entry.name);
      const skillFilePath = join(skillDirPath, "SKILL.md");

      try {
        const content = await readFile(skillFilePath, "utf-8");
        const { frontmatter, body } = parseFrontmatter(content);

        const def = frontmatterToDefinition(
          entry.name,
          frontmatter,
          body,
          skillDirPath
        );

        const skill = this.register(def);
        loaded.push(skill);
      } catch {
        // SKILL.md doesn't exist or can't be read — skip
      }
    }

    return loaded;
  }

  /**
   * Get a skill by name.
   */
  get(name: string): Skill | undefined {
    return this.skills.get(name);
  }

  /**
   * List all registered skills.
   */
  list(): Skill[] {
    return Array.from(this.skills.values());
  }

  /**
   * List skills available to the user (user-invocable).
   */
  listUserInvocable(): Skill[] {
    return this.list().filter((s) => s.userInvocable);
  }

  /**
   * Search skills by keyword.
   */
  search(query: string, maxResults = 10): Skill[] {
    const queryLower = query.toLowerCase();
    const scored = this.list().map((skill) => {
      let score = 0;
      if (skill.name.toLowerCase().includes(queryLower)) score += 10;
      if (skill.description.toLowerCase().includes(queryLower)) score += 5;
      if (skill.whenToUse?.toLowerCase().includes(queryLower)) score += 3;
      for (const word of queryLower.split(/\s+/)) {
        if (skill.name.toLowerCase().includes(word)) score += 2;
        if (skill.description.toLowerCase().includes(word)) score += 1;
      }
      return { skill, score };
    });

    return scored
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxResults)
      .map(({ skill }) => skill);
  }

  /**
   * Find skills whose path patterns match a given file path.
   */
  findByPath(filePath: string): Skill[] {
    return this.list().filter((skill) => {
      if (!skill.paths || skill.paths.length === 0) return false;
      return skill.paths.some((pattern) => matchesPattern(filePath, pattern));
    });
  }

  /**
   * Invoke a skill and return the prompt content.
   */
  invoke(name: string, args?: string): string | null {
    const skill = this.skills.get(name);
    if (!skill) return null;
    return skill.getPrompt(args);
  }

  /**
   * Build system prompt section listing available skills.
   */
  buildSystemPromptSection(): string {
    const skills = this.listUserInvocable();
    if (skills.length === 0) return "";

    const lines = [
      "# Available Skills",
      "",
      "You can invoke these skills using the Skill tool:",
      "",
    ];

    for (const skill of skills) {
      const argHint = skill.argumentHint
        ? ` — args: ${skill.argumentHint}`
        : "";
      lines.push(`- **/${skill.name}**: ${skill.description}${argHint}`);
      if (skill.whenToUse) {
        lines.push(`  _When to use: ${skill.whenToUse}_`);
      }
    }

    return lines.join("\n");
  }

  /**
   * Remove all registered skills.
   */
  clear(): void {
    this.skills.clear();
  }
}

// ─── Skill Builder ───────────────────────────────────────────────────

function buildSkill(def: SkillDefinition): Skill {
  return {
    name: def.name,
    displayName: def.displayName ?? def.name,
    description: def.description,
    whenToUse: def.whenToUse,
    argumentHint: def.argumentHint,
    argumentNames: def.argumentNames ?? [],
    allowedTools: def.allowedTools ?? [],
    model: def.model,
    userInvocable: def.userInvocable ?? true,
    paths: def.paths,
    source: def.source,
    skillRoot: def.skillRoot,

    getPrompt(args?: string): string {
      let content = def.content;

      // Prepend base directory if available
      if (def.skillRoot) {
        content = `Base directory for this skill: ${def.skillRoot}\n\n${content}`;
      }

      // Substitute arguments
      if (args && def.argumentNames && def.argumentNames.length > 0) {
        const argValues = parseArgs(args, def.argumentNames);
        for (const [key, value] of Object.entries(argValues)) {
          content = content.replace(
            new RegExp(`\\$\\{${key}\\}`, "g"),
            value
          );
        }
      } else if (args) {
        // Substitute $ARGUMENTS placeholder
        content = content.replace(/\$\{?ARGUMENTS\}?/g, args);
      }

      return content;
    },
  };
}

// ─── Frontmatter Parser ─────────────────────────────────────────────

function parseFrontmatter(raw: string): {
  frontmatter: SkillFrontmatter;
  body: string;
} {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: raw };
  }

  const frontmatterText = match[1]!;
  const body = match[2]!;

  const frontmatter: SkillFrontmatter = {};
  for (const line of frontmatterText.split("\n")) {
    const colonIdx = line.indexOf(":");
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim();
    let value: string | boolean = line.slice(colonIdx + 1).trim();

    // Remove surrounding quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    // Parse boolean values
    if (value === "true") {
      frontmatter[key] = true;
    } else if (value === "false") {
      frontmatter[key] = false;
    } else {
      frontmatter[key] = value;
    }
  }

  return { frontmatter, body };
}

function frontmatterToDefinition(
  dirName: string,
  fm: SkillFrontmatter,
  body: string,
  skillRoot: string
): SkillDefinition {
  const description =
    typeof fm.description === "string"
      ? fm.description
      : `Skill: ${dirName}`;

  const allowedTools = fm["allowed-tools"]
    ? Array.isArray(fm["allowed-tools"])
      ? fm["allowed-tools"]
      : String(fm["allowed-tools"])
          .split(",")
          .map((s: string) => s.trim())
    : [];

  const args = fm.arguments
    ? Array.isArray(fm.arguments)
      ? fm.arguments
      : String(fm.arguments)
          .split(",")
          .map((s: string) => s.trim())
    : [];

  const paths = fm.paths
    ? Array.isArray(fm.paths)
      ? fm.paths
      : String(fm.paths)
          .split(",")
          .map((s: string) => s.trim())
    : undefined;

  return {
    name: dirName,
    displayName: fm.name != null ? String(fm.name) : undefined,
    description,
    whenToUse: fm.when_to_use as string | undefined,
    argumentHint: fm["argument-hint"] as string | undefined,
    argumentNames: args,
    allowedTools,
    model: fm.model as string | undefined,
    userInvocable:
      fm["user-invocable"] === undefined
        ? true
        : fm["user-invocable"] === true ||
          fm["user-invocable"] === "true",
    paths,
    content: body,
    skillRoot,
    source: "disk",
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────

function parseArgs(
  argString: string,
  argNames: string[]
): Record<string, string> {
  const result: Record<string, string> = {};
  const parts = argString.split(/\s+/);

  for (let i = 0; i < argNames.length && i < parts.length; i++) {
    result[argNames[i]!] = parts[i]!;
  }

  // If there's remaining text, add it to the last arg
  if (parts.length > argNames.length && argNames.length > 0) {
    const lastArg = argNames[argNames.length - 1]!;
    result[lastArg] = parts.slice(argNames.length - 1).join(" ");
  }

  return result;
}

function matchesPattern(filePath: string, pattern: string): boolean {
  // Simple glob matching
  const regex = new RegExp(
    "^" +
      pattern
        .replace(/\*\*/g, "DOUBLE_STAR")
        .replace(/\*/g, "[^/]*")
        .replace(/DOUBLE_STAR/g, ".*")
        .replace(/\?/g, ".") +
      "$"
  );
  return regex.test(filePath);
}
