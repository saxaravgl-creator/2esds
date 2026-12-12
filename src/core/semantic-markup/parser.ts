/**
 * Parser v1 for the ADR-004 inline bracketed span grammar.
 *
 * Grammar: `[content]{.st-xx .st-yy}` — one line, non-empty content, one or
 * more unique class IDs from the canonical registry, immediately following
 * attributes. Only inline spans; nested/overlapping semantic spans and
 * arbitrary attributes are rejected as literal text with diagnostics.
 * Inline code spans and fenced code blocks are never interpreted as ESDS
 * markup. `[text](url)`, reference links, images and plain brackets are
 * unaffected. The source text is never modified; the parser is deterministic
 * and linear over the scanned range.
 */

import { isSemanticClassId, semanticClassIds, type SemanticClassId } from "../semantic-classes";
import { getSemanticCombinationStatus } from "../semantic-classes/rules";
import type {
	SemanticMarkupDiagnostic,
	SemanticMarkupDiagnosticCode,
	SemanticMarkupSeverity,
	SemanticParseResult,
	SemanticSpan,
	SpanCombinationStatus,
} from "./types";

const ID_ORDER = new Map<string, number>(semanticClassIds.map((id, index) => [id, index]));

const ESCAPABLE = new Set("[\\]{}()<>#*+-._!`|~^\"'$/".split(""));

const FENCE_PATTERN = /^\s{0,3}(`{3,}|~{3,})/;

interface SpanCandidate {
	readonly contentStart: number;
	readonly contentEnd: number;
	readonly end: number;
	readonly classIds: readonly string[];
}

function canonicalOrder(first: string, second: string): number {
	return (ID_ORDER.get(first) ?? 0) - (ID_ORDER.get(second) ?? 0);
}

/** Deterministic distinct unordered pairs of the given class IDs. */
function* distinctPairs(
	classIds: readonly SemanticClassId[],
): Generator<[SemanticClassId, SemanticClassId]> {
	for (let i = 0; i < classIds.length; i += 1) {
		const first = classIds[i];
		if (first === undefined) continue;
		for (let j = i + 1; j < classIds.length; j += 1) {
			const second = classIds[j];
			if (second === undefined) continue;
			yield [first, second];
		}
	}
}

function aggregateCombinationStatus(classIds: readonly SemanticClassId[]): SpanCombinationStatus {
	const rank: Record<SpanCombinationStatus, number> = {
		disallowed: 3,
		undecided: 2,
		contextual: 1,
		allowed: 0,
	};
	let worst: SpanCombinationStatus = "allowed";
	for (const [first, second] of distinctPairs(classIds)) {
		const status = getSemanticCombinationStatus(first, second);
		if (rank[status] > rank[worst]) worst = status;
	}
	return worst;
}

function combinationDiagnostics(
	classIds: readonly SemanticClassId[],
	start: number,
	end: number,
): SemanticMarkupDiagnostic[] {
	const diagnostics: SemanticMarkupDiagnostic[] = [];
	for (const [first, second] of distinctPairs(classIds)) {
		{
			const status = getSemanticCombinationStatus(first, second);
			let code: SemanticMarkupDiagnosticCode;
			let severity: SemanticMarkupSeverity;
			let message: string;
			if (status === "disallowed") {
				code = "st-markup-disallowed-combination";
				severity = "error";
				message = `Combination ${first} + ${second} is disallowed; the span is not styled.`;
			} else if (status === "undecided") {
				code = "st-markup-undecided-combination";
				severity = "warning";
				message = `Combination ${first} + ${second} is undecided; no automatic joint styling is performed.`;
			} else if (status === "contextual") {
				code = "st-markup-contextual-combination";
				severity = "info";
				message = `Combination ${first} + ${second} is contextual; apply only when the approved context rule holds.`;
			} else {
				continue;
			}
			diagnostics.push({ code, severity, message, start, end, classIds: [first, second] });
		}
	}
	return diagnostics;
}

/** True when `ch` can be consumed as a backslash escape. */
function isEscaped(text: string, index: number): boolean {
	if (text[index] !== "\\") return false;
	const next = text[index + 1];
	return next !== undefined && ESCAPABLE.has(next);
}

/**
 * Skip an inline code span starting at a backtick run at `index`.
 * Returns the index just past the closing run, or -1 when unmatched.
 */
function skipInlineCode(text: string, index: number): number {
	let runLength = 0;
	let i = index;
	while (i < text.length && text[i] === "`") {
		runLength += 1;
		i += 1;
	}
	const closing = "`".repeat(runLength);
	const found = text.indexOf(closing, i);
	if (found === -1) return -1;
	return found + runLength;
}

/**
 * Scan content between `contentStart` and a closing `]` at depth 0.
 * Returns the index of the closing `]`, or -1 when the span does not close.
 */
function findClosingBracket(text: string, contentStart: number, limit: number): number {
	let depth = 0;
	let i = contentStart;
	while (i < limit) {
		if (isEscaped(text, i)) {
			i += 2;
			continue;
		}
		const ch = text[i];
		if (ch === "`") {
			const skipped = skipInlineCode(text, i);
			if (skipped === -1) {
				i += 1;
				continue;
			}
			i = skipped;
			continue;
		}
		if (ch === "[") {
			depth += 1;
			i += 1;
			continue;
		}
		if (ch === "]") {
			if (depth === 0) return i;
			depth -= 1;
			i += 1;
			continue;
		}
		i += 1;
	}
	return -1;
}

/**
 * Parse the attribute block that must start with `{` at `attrStart`.
 * Returns class tokens and the index just past `}`, or null when the block
 * is not a well-formed ESDS class attribute list.
 */
function parseAttributeBlock(
	text: string,
	attrStart: number,
	limit: number,
): { classIds: readonly string[]; end: number } | null {
	if (text[attrStart] !== "{") return null;
	let i = attrStart + 1;
	let sawToken = false;
	let tokenBoundary = true;
	const classIds: string[] = [];
	while (i < limit) {
		const ch = text[i];
		if (ch === "}") {
			return sawToken ? { classIds, end: i + 1 } : null;
		}
		if (ch === " " || ch === "\t") {
			tokenBoundary = true;
			i += 1;
			continue;
		}
		if (ch !== "." || !tokenBoundary) return null;
		let tokenEnd = i + 1;
		while (tokenEnd < limit && /[A-Za-z0-9-]/.test(text.charAt(tokenEnd))) tokenEnd += 1;
		const token = text.slice(i + 1, tokenEnd);
		if (!/^st-[A-Za-z0-9-]+$/.test(token)) return null;
		classIds.push(token);
		sawToken = true;
		tokenBoundary = false;
		i = tokenEnd;
	}
	return null;
}

/** True when a failing attribute block looks like an ESDS span attempt. */
function looksLikeClassAttributeBlock(text: string, attrStart: number): boolean {
	return /^\{\s*\./.test(text.slice(attrStart));
}

/** Detect a nested span candidate inside span content. */
function hasNestedSpanCandidate(text: string, contentStart: number, contentEnd: number): boolean {
	let i = contentStart;
	while (i < contentEnd) {
		if (isEscaped(text, i)) {
			i += 2;
			continue;
		}
		if (text[i] === "`") {
			const skipped = skipInlineCode(text, i);
			i = skipped === -1 ? i + 1 : skipped;
			continue;
		}
		if (text[i] === "!") {
			i += 2;
			continue;
		}
		if (text[i] === "[") {
			const close = findClosingBracket(text, i + 1, contentEnd);
			if (close === -1) {
				i += 1;
				continue;
			}
			if (text[close + 1] === "{") return true;
			i = close + 1;
			continue;
		}
		i += 1;
	}
	return false;
}

/**
 * Try to match one full span at an opening `[` at `openIndex`.
 * Returns null when the text at `openIndex` is not a valid ESDS span.
 */
function matchSpanAt(text: string, openIndex: number, limit: number): SpanCandidate | null {
	const contentStart = openIndex + 1;
	const close = findClosingBracket(text, contentStart, limit);
	if (close === -1) return null;
	if (text[close + 1] !== "{") return null;
	const attrs = parseAttributeBlock(text, close + 1, limit);
	if (!attrs) return null;
	return {
		contentStart,
		contentEnd: close,
		end: attrs.end,
		classIds: attrs.classIds,
	};
}

interface LineScanResult {
	readonly spans: SemanticSpan[];
	readonly diagnostics: SemanticMarkupDiagnostic[];
}

/**
 * Scan one text region for spans. `searchEnd` bounds the scan; spans must
 * close before it. Diagnostics are emitted for malformed ESDS-shaped
 * constructs, unknown/duplicate IDs and non-allowed combinations.
 */
function scanRegion(
	text: string,
	regionStart: number,
	searchEnd: number,
	offset: number,
): LineScanResult {
	const spans: SemanticSpan[] = [];
	const diagnostics: SemanticMarkupDiagnostic[] = [];
	let i = regionStart;
	while (i < searchEnd) {
		if (isEscaped(text, i)) {
			i += 2;
			continue;
		}
		const ch = text[i];
		if (ch === "`") {
			const skipped = skipInlineCode(text, i);
			i = skipped === -1 ? i + 1 : skipped;
			continue;
		}
		if (ch === "!") {
			i += 2;
			continue;
		}
		if (ch !== "[") {
			i += 1;
			continue;
		}
		const candidate = matchSpanAt(text, i, searchEnd);
		if (!candidate) {
			const close = findClosingBracket(text, i + 1, searchEnd);
			if (close === -1) break;
			if (text[close + 1] === "{" && looksLikeClassAttributeBlock(text, close + 1)) {
				diagnostics.push({
					code: "st-markup-malformed",
					severity: "warning",
					message:
						"The bracketed span attributes are malformed; the construct remains literal text.",
					start: offset + i,
					end: offset + close + 1,
					classIds: [],
				});
			}
			i = close + 1;
			continue;
		}
		const rawIds = candidate.classIds;
		const contentLength = candidate.contentEnd - candidate.contentStart;
		const attrStart = candidate.contentEnd + 1;
		const attrEnd = candidate.end;
		if (contentLength === 0) {
			diagnostics.push({
				code: "st-markup-empty-content",
				severity: "warning",
				message:
					"A semantic span must have non-empty content; the construct remains literal text.",
				start: offset + i,
				end: offset + candidate.end,
				classIds: rawIds,
			});
			i = candidate.end;
			continue;
		}
		const unknown = rawIds.filter((id) => !isSemanticClassId(id));
		if (unknown.length > 0) {
			diagnostics.push({
				code: "st-markup-unknown-id",
				severity: "warning",
				message: `Unknown semantic class ID in span attributes: ${unknown.join(", ")}.`,
				start: offset + attrStart,
				end: offset + attrEnd,
				classIds: unknown,
			});
			i = candidate.end;
			continue;
		}
		const duplicates = rawIds.filter((id, index) => rawIds.indexOf(id) !== index);
		if (duplicates.length > 0) {
			diagnostics.push({
				code: "st-markup-duplicate-id",
				severity: "error",
				message: `Duplicate semantic class ID in span attributes: ${[...new Set(duplicates)].join(", ")}.`,
				start: offset + attrStart,
				end: offset + attrEnd,
				classIds: [...new Set(duplicates)],
			});
			i = candidate.end;
			continue;
		}
		if (hasNestedSpanCandidate(text, candidate.contentStart, candidate.contentEnd)) {
			diagnostics.push({
				code: "st-markup-nested-span",
				severity: "error",
				message:
					"Nested semantic spans are not supported; the outer construct remains literal text.",
				start: offset + i,
				end: offset + candidate.end,
				classIds: rawIds,
			});
			i = candidate.contentStart;
			continue;
		}
		const classIds = [...rawIds].sort(canonicalOrder) as SemanticClassId[];
		spans.push({
			classIds,
			combinationStatus: aggregateCombinationStatus(classIds),
			start: offset + i,
			end: offset + candidate.end,
			contentStart: offset + candidate.contentStart,
			contentEnd: offset + candidate.contentEnd,
			content: text.slice(candidate.contentStart, candidate.contentEnd),
		});
		diagnostics.push(...combinationDiagnostics(classIds, offset + attrStart, offset + attrEnd));
		i = candidate.end;
	}
	return { spans, diagnostics };
}

/** Scan a single line for inline spans (inline code and escapes respected). */
export function parseSemanticMarkupLine(line: string, lineOffset = 0): SemanticParseResult {
	const { spans, diagnostics } = scanRegion(line, 0, line.length, lineOffset);
	return {
		spans,
		diagnostics: [...diagnostics].sort(byDiagnosticOrder),
	};
}

/** Deterministic diagnostic order: start, then code, then message. */
function byDiagnosticOrder(
	first: SemanticMarkupDiagnostic,
	second: SemanticMarkupDiagnostic,
): number {
	if (first.start !== second.start) return first.start - second.start;
	if (first.code !== second.code) return first.code < second.code ? -1 : 1;
	if (first.end !== second.end) return first.end - second.end;
	return first.message < second.message ? -1 : first.message > second.message ? 1 : 0;
}

/**
 * Parse a full source text: fenced code blocks are skipped entirely,
 * every other line is scanned for inline spans.
 */
export function parseSemanticMarkup(source: string): SemanticParseResult {
	const spans: SemanticSpan[] = [];
	const diagnostics: SemanticMarkupDiagnostic[] = [];
	const lines = source.split("\n");
	let offset = 0;
	let fenceChar: string | null = null;
	let fenceLength = 0;
	for (const line of lines) {
		const fenceToken = FENCE_PATTERN.exec(line)?.[1];
		if (fenceChar === null) {
			if (fenceToken) {
				fenceChar = fenceToken.charAt(0);
				fenceLength = fenceToken.length;
			} else {
				const result = scanRegion(line, 0, line.length, offset);
				spans.push(...result.spans);
				diagnostics.push(...result.diagnostics);
			}
		} else if (
			fenceToken &&
			fenceToken.charAt(0) === fenceChar &&
			fenceToken.length >= fenceLength &&
			line.trim() === fenceToken
		) {
			fenceChar = null;
			fenceLength = 0;
		}
		offset += line.length + 1;
	}
	return {
		spans,
		diagnostics: [...diagnostics].sort(byDiagnosticOrder),
	};
}
