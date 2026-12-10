/**
 * Agent discovery and configuration
 */

import { warn } from "../lib/safe-notify.ts";
import * as fs from "node:fs";
import * as path from "node:path";
import { CONFIG_DIR_NAME, getAgentDir, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { splitModelSpec } from "./model-spec.ts";

export type AgentScope = "user" | "project" | "both";

// ── Reviewer metadata ──────────────────────────────────────────────────────
// `reviewerKind` (string | undefined): single-token declaration that this agent
// is a reviewer. Recognised values: "implementation" (review-code, owns
// correctness), "tests" (review-tests, owns coverage), "plan" (review-plan,
// reviews a plan before implementation starts). Any other value is parsed but
// the runtime emits a warning and treats the agent as having no reviewerKind.
// Set explicitly in frontmatter as `reviewer_kind: implementation`,
// `reviewer_kind: tests` or `reviewer_kind: plan`. Every agent that reviews
// declares one: the work-order record gate reads `reviewerKind !== undefined`
// (WO-2026-074).
//
// `reviewParentRequirements` (ReviewRequirementKind[] | undefined): parsed from
// comma-separated frontmatter `requires_parent_reviewers: implementation,tests`
// (kind tokens, not agent names — e.g. `review-code` reviews the `implementation`
// kind). When a parent (e.g. implement) declares this list, the harness
// emits a soft prompt to the parent at stop time if any required reviewerKind
// has not yet been spawned from this parent. See the "Reviewer invocation
// guard" section in `decisions/subagents/004-parallel-review-gate.md`.
// `plan` is not a requirement kind: a plan review is a phase, not a
// post-implementation gate, so it neither satisfies nor may be demanded by one
// (WO-2026-074 Q-074-a).
//
// Frontmatter keys are snake_case (`reviewer_kind`, `requires_parent_reviewers`)
// to keep YAML legible. The TypeScript fields on `AgentConfig` are camelCase
// (`reviewerKind`, `reviewParentRequirements`) to match the existing
// `allowedSubagents` / `excludeTools` convention. We accept both snake_case
// and camelCase YAML keys for forward compatibility.
export type ReviewerKind = "implementation" | "tests" | "plan";

/** Kinds a parent may require in `requires_parent_reviewers`, and the only kinds that
 *  count as a review round. A positive list, so a new review phase stays out of the
 *  parent gate and out of the round counter until an author puts it here: a plan review
 *  is a phase, not a post-implementation gate (WO-2026-074 Q-074-a). */
export const REVIEW_REQUIREMENT_KINDS = ["implementation", "tests"] as const;

export type ReviewRequirementKind = (typeof REVIEW_REQUIREMENT_KINDS)[number];

const RECOGNISED_REVIEWER_KINDS = new Set<string>(["implementation", "tests", "plan"]);

/** The two places that must treat requirement kinds specially narrow through this:
 *  the `requires_parent_reviewers` parser and the review-round counter. */
export function isReviewRequirementKind(kind: string): kind is ReviewRequirementKind {
	return (REVIEW_REQUIREMENT_KINDS as readonly string[]).includes(kind);
}

export interface AgentConfig {
	name: string;
	description: string;
	tools?: string[];
	model?: string;
	systemPrompt: string;
	source: "user" | "project";
	filePath: string;
	allowedSubagents?: string[];
	/** Bare `provider/id` entries a spawn's `model` may name (decision 054). */
	allowedModels?: string[];
	excludeTools?: string[];
	/** Single-token reviewer classification; undefined for non-reviewer agents. */
	reviewerKind?: ReviewerKind;
	/**
	 * Reviewer kinds this agent requires its parent to have spawned before
	 * the parent can stop. Empty/absent means "no gate applies" — used for
	 * scout-code, review-code, review-plan, and other non-implementer agents.
	 */
	reviewParentRequirements?: ReviewRequirementKind[];
}

export interface AgentDiscoveryResult {
	agents: AgentConfig[];
	projectAgentsDir: string | null;
}

// ── Agent directory cache ──────────────────────────────────────────────────
// Module-level cache keyed by (dir, source) to avoid re-reading agent .md
// files on every `subagent` tool call. Validated by comparing max mtime of
// the directory and each .md file, plus file count — any change (edit, add,
// remove) invalidates the cache.

type DirCacheKey = string; // `${dir}:${source}`

interface DirCacheEntry {
	mtime: number;    // max mtime of the dir + all .md files
	fileCount: number; // count of .md files seen
	agents: AgentConfig[];
}

const dirCache = new Map<DirCacheKey, DirCacheEntry>();

/** @internal test hook — allows tests to inspect and clear the cache. */
export const _testDirCache = dirCache;

function computeDirFingerprint(dir: string): { maxMtime: number; fileCount: number } {
	let maxMtime = 0;
	let fileCount = 0;

	if (!fs.existsSync(dir)) return { maxMtime, fileCount };

	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return { maxMtime, fileCount };
	}

	for (const entry of entries) {
		if (!entry.name.endsWith(".md")) continue;
		if (!entry.isFile() && !entry.isSymbolicLink()) continue;
		try {
			const stat = fs.statSync(path.join(dir, entry.name));
			if (stat.mtimeMs > maxMtime) maxMtime = stat.mtimeMs;
			fileCount++;
		} catch {
			// unreadable file — skip
		}
	}

	// Also include the dir mtime as a coarse signal
	try {
		const dirStat = fs.statSync(dir);
		if (dirStat.mtimeMs > maxMtime) maxMtime = dirStat.mtimeMs;
	} catch { /* */ }

	return { maxMtime, fileCount };
}

function loadAgentsFromDirUncached(dir: string, source: "user" | "project"): AgentConfig[] {
	const agents: AgentConfig[] = [];

	if (!fs.existsSync(dir)) {
		return agents;
	}

	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return agents;
	}

	for (const entry of entries) {
		if (!entry.name.endsWith(".md")) continue;
		if (!entry.isFile() && !entry.isSymbolicLink()) continue;

		const filePath = path.join(dir, entry.name);
		let content: string;
		try {
			content = fs.readFileSync(filePath, "utf-8");
		} catch {
			continue;
		}

		const { frontmatter, body } = parseFrontmatter<Record<string, string>>(content);

		if (!frontmatter.name || !frontmatter.description) {
			continue;
		}

		const tools = frontmatter.tools
			?.split(",")
			.map((t: string) => t.trim())
			.filter(Boolean);

		const allowedSubagents = frontmatter.allowedSubagents
			?.split(",")
			.map((a: string) => a.trim())
			.filter(Boolean);

		const excludeTools = frontmatter.excludeTools
			?.split(",")
			.map((t: string) => t.trim())
			.filter(Boolean);

		// `allowedModels: provider/id, provider/id` (decision 054). An entry with a
		// `:level` suffix is dropped with a warning: the level comes from the seat.
		const rawAllowedModels = frontmatter.allowedModels
			?.split(",")
			.map((m: string) => m.trim())
			.filter(Boolean);
		const withLevel = rawAllowedModels?.filter((m) => splitModelSpec(m).level !== undefined) ?? [];
		if (withLevel.length > 0) {
			warn(
				`[subagent-async] Agent "${frontmatter.name}" lists ${withLevel.join(", ")} in allowedModels ` +
					`with a :level suffix. allowedModels takes bare provider/id entries; the level comes from ` +
					`the seat. They will be ignored.`,
			);
		}
		const allowedModels = rawAllowedModels?.filter((m) => splitModelSpec(m).level === undefined);

		// Parse `reviewer_kind: implementation | tests | plan` (snake_case YAML key;
		// also accept camelCase `reviewerKind` for forward compatibility).
		// Single token, not a list. Empty / missing → undefined (no reviewerKind).
		// Unknown values warn and fall through to undefined so the agent is not
		// miscategorised.
		let reviewerKind: ReviewerKind | undefined;
		const rawReviewerKind =
			(frontmatter.reviewer_kind as string | undefined)?.trim() ??
			(frontmatter.reviewerKind as string | undefined)?.trim();
		if (rawReviewerKind) {
			if (RECOGNISED_REVIEWER_KINDS.has(rawReviewerKind)) {
				reviewerKind = rawReviewerKind as ReviewerKind;
			} else {
				warn(
					`[subagent-async] Agent "${frontmatter.name}" declares unknown reviewer_kind "${rawReviewerKind}". ` +
						`Recognised values: ${[...RECOGNISED_REVIEWER_KINDS].join(", ")}. Treating as no reviewerKind.`,
				);
			}
		}

		// Parse `requires_parent_reviewers: review-code,review-tests` (snake_case
		// YAML key; also accept camelCase `requiresParentReviewers`). The
		// frontmatter uses post-implementation ReviewerKind tokens directly
		// (already canonical). Empty / missing → undefined (no gate). `plan` and
		// unknown values are skipped with a warning so a typo in one agent doesn't
		// break the gate for everyone.
		let reviewParentRequirements: ReviewRequirementKind[] | undefined;
		const rawRequirements =
			(frontmatter.requires_parent_reviewers as string | undefined)?.trim() ??
			(frontmatter.requiresParentReviewers as string | undefined)?.trim();
		if (rawRequirements) {
			const tokens = rawRequirements
				.split(",")
				.map((s: string) => s.trim())
				.filter(Boolean);
			const resolved: ReviewRequirementKind[] = [];
			const notRequireable: string[] = [];
			const unknown: string[] = [];
			for (const token of tokens) {
				if (isReviewRequirementKind(token)) {
					resolved.push(token);
				} else if (RECOGNISED_REVIEWER_KINDS.has(token)) {
					notRequireable.push(token);
				} else {
					unknown.push(token);
				}
			}
			if (notRequireable.length > 0) {
				warn(
					`[subagent-async] Agent "${frontmatter.name}" lists ${notRequireable.join(", ")} ` +
						`in requires_parent_reviewers, which accepts post-implementation kinds only ` +
						`(plan is a review phase, not a gate). Requireable kinds: ` +
						`${REVIEW_REQUIREMENT_KINDS.join(", ")}. They will be ignored.`,
				);
			}
			if (unknown.length > 0) {
				warn(
					`[subagent-async] Agent "${frontmatter.name}" declares unknown reviewer kind(s) ` +
						`in requires_parent_reviewers: ${unknown.join(", ")}. Recognised values: ` +
						`${REVIEW_REQUIREMENT_KINDS.join(", ")}. They will be ignored.`,
				);
			}
			reviewParentRequirements = resolved.length > 0 ? resolved : undefined;
		}

		agents.push({
			name: frontmatter.name,
			description: frontmatter.description,
			tools: tools && tools.length > 0 ? tools : undefined,
			model: frontmatter.model,
			systemPrompt: body,
			source,
			filePath,
			allowedSubagents: allowedSubagents && allowedSubagents.length > 0 ? allowedSubagents : undefined,
			allowedModels: allowedModels && allowedModels.length > 0 ? allowedModels : undefined,
			excludeTools: excludeTools && excludeTools.length > 0 ? excludeTools : undefined,
			reviewerKind,
			reviewParentRequirements,
		});
	}

	return agents;
}

function loadAgentsFromDir(dir: string, source: "user" | "project"): AgentConfig[] {
	const { maxMtime, fileCount } = computeDirFingerprint(dir);
	const cacheKey: DirCacheKey = `${dir}:${source}`;
	const cached = dirCache.get(cacheKey);
	if (cached && cached.mtime === maxMtime && cached.fileCount === fileCount) {
		return cached.agents;
	}
	const agents = loadAgentsFromDirUncached(dir, source);
	dirCache.set(cacheKey, { mtime: maxMtime, fileCount, agents });
	return agents;
}

/** @internal test hook — exposes the cached loader so tests can prime and
 *  inspect the cache against temp directories. */
export const _loadAgentsFromDir = loadAgentsFromDir;

function isDirectory(p: string): boolean {
	try {
		return fs.statSync(p).isDirectory();
	} catch {
		return false;
	}
}

function findNearestProjectAgentsDir(cwd: string): string | null {
	let currentDir = cwd;
	while (true) {
		const candidate = path.join(currentDir, CONFIG_DIR_NAME, "agents");
		if (isDirectory(candidate)) return candidate;

		const parentDir = path.dirname(currentDir);
		if (parentDir === currentDir) return null;
		currentDir = parentDir;
	}
}

export function discoverAgents(cwd: string, scope: AgentScope): AgentDiscoveryResult {
	const userDir = path.join(getAgentDir(), "agents");
	// `scope: "user"` never loads project agents, so skip the walk up to `/`
	// for a result that would be discarded. `projectAgentsDir` is null in that
	// case, matching the "project agents not in play" meaning of the field.
	const projectAgentsDir = scope === "user" ? null : findNearestProjectAgentsDir(cwd);

	const userAgents = scope === "project" ? [] : loadAgentsFromDir(userDir, "user");
	const projectAgents = scope === "user" || !projectAgentsDir ? [] : loadAgentsFromDir(projectAgentsDir, "project");

	const agentMap = new Map<string, AgentConfig>();

	if (scope === "both") {
		for (const agent of userAgents) agentMap.set(agent.name, agent);
		for (const agent of projectAgents) agentMap.set(agent.name, agent);
	} else if (scope === "user") {
		for (const agent of userAgents) agentMap.set(agent.name, agent);
	} else {
		for (const agent of projectAgents) agentMap.set(agent.name, agent);
	}

	return { agents: Array.from(agentMap.values()), projectAgentsDir };
}

export function formatAgentList(agents: AgentConfig[], maxItems: number): { text: string; remaining: number } {
	if (agents.length === 0) return { text: "none", remaining: 0 };
	const listed = agents.slice(0, maxItems);
	const remaining = agents.length - listed.length;
	return {
		text: listed.map((a) => `${a.name} (${a.source}): ${a.description}`).join("; "),
		remaining,
	};
}
