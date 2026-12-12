import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";

const FORBIDDEN_GLOBALS = new Set([
	"document",
	"window",
	"HTMLElement",
	"MutationObserver",
	"localStorage",
	"sessionStorage",
	"fetch",
	"XMLHttpRequest",
	"WebSocket",
	"process",
	"Buffer",
]);

function getCoreFiles(repositoryRoot: string): string[] {
	const output = execFileSync("git", ["ls-files", "src/core"], {
		encoding: "utf8",
		cwd: repositoryRoot,
	});
	return output
		.split("\n")
		.filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"));
}

function inspectCoreFile(file: string, repositoryRoot: string): string[] {
	const absoluteFile = path.resolve(repositoryRoot, file);
	const coreRoot = path.resolve(repositoryRoot, "src/core");
	const source = readFileSync(absoluteFile, "utf8");
	const sourceFile = ts.createSourceFile(
		file,
		source,
		ts.ScriptTarget.Latest,
		true,
	);
	const violations: string[] = [];

	const lineOf = (node: ts.Node) =>
		sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
		1;

	const checkModule = (moduleSpecifier: ts.Expression, node: ts.Node) => {
		if (!ts.isStringLiteral(moduleSpecifier)) return;
		const moduleName = moduleSpecifier.text;
		const line = lineOf(node);
		if (!moduleName.startsWith(".")) {
			violations.push(
				`${file}:${line}: external import "${moduleName}"`,
			);
			return;
		}
		const resolved = path.resolve(path.dirname(absoluteFile), moduleName);
		const relative = path.relative(coreRoot, resolved);
		if (
			relative === ".." ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative)
		) {
			violations.push(
				`${file}:${line}: import escapes src/core: "${moduleName}"`,
			);
		}
	};

	const visit = (node: ts.Node) => {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			if (node.moduleSpecifier) checkModule(node.moduleSpecifier, node);
		}
		if (ts.isImportEqualsDeclaration(node)) {
			violations.push(
				`${file}:${lineOf(node)}: import-equals is not allowed in core`,
			);
		}
		if (ts.isCallExpression(node)) {
			if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
				violations.push(
					`${file}:${lineOf(node)}: dynamic import is not allowed in core`,
				);
			}
			if (
				ts.isIdentifier(node.expression) &&
				node.expression.text === "require"
			) {
				violations.push(
					`${file}:${lineOf(node)}: require() is not allowed in core`,
				);
			}
		}
		if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) {
			violations.push(
				`${file}:${lineOf(node)}: host/global API "${node.text}"`,
			);
		}
		ts.forEachChild(node, visit);
	};

	visit(sourceFile);
	return violations;
}

describe("core architecture boundary", () => {
	it(
		"keeps all core modules pure and independent of host, UI, storage and Node APIs",
		() => {
			const repositoryRoot = process.cwd();
			const coreFiles = getCoreFiles(repositoryRoot);
			const violations = coreFiles.flatMap((file) =>
				inspectCoreFile(file, repositoryRoot),
			);

			expect(coreFiles.length).toBeGreaterThan(0);
			expect(violations).toEqual([]);
		},
	);
});
