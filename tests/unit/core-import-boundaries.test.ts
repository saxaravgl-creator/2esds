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

function getCoreFiles(root: string): string[] {
	const output = execFileSync("git", ["ls-files", "src/core"], {
		encoding: "utf8",
		cwd: root,
	});
	return output
		.split("\n")
		.filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"));
}

function inspectCoreFile(file: string, root: string): string[] {
	const absoluteFile = path.resolve(root, file);
	const coreRoot = path.resolve(root, "src/core");
	const source = readFileSync(absoluteFile, "utf8");
	const sourceFile = ts.createSourceFile(
		file,
		source,
		ts.ScriptTarget.Latest,
		true,
	);
	const violations: string[] = [];

	const report = (message: string) => {
		violations.push(`${file}: ${message}`);
	};

	const inspectModule = (specifier: ts.Expression) => {
		if (!ts.isStringLiteral(specifier)) return;
		const moduleName = specifier.text;
		if (!moduleName.startsWith(".")) {
			report("external import");
			return;
		}
		const resolved = path.resolve(path.dirname(absoluteFile), moduleName);
		const relative = path.relative(coreRoot, resolved);
		if (
			relative === ".." ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative)
		) {
			report("import escapes src/core");
		}
	};

	const visit = (node: ts.Node) => {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			if (node.moduleSpecifier) inspectModule(node.moduleSpecifier);
		}
		if (ts.isImportEqualsDeclaration(node)) {
			report("import-equals is not allowed");
		}
		if (ts.isCallExpression(node)) {
			if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
				report("dynamic import is not allowed");
			}
			if (
				ts.isIdentifier(node.expression) &&
				node.expression.text === "require"
			) {
				report("require() is not allowed");
			}
		}
		if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) {
			report(`forbidden global: ${node.text}`);
		}
		ts.forEachChild(node, visit);
	};

	visit(sourceFile);
	return violations;
}

describe("core architecture boundary", () => {
	it("keeps all core modules pure and independent of host, UI, storage and Node APIs", () => {
		const repositoryRoot = process.cwd();
		const coreFiles = getCoreFiles(repositoryRoot);
		const violations = coreFiles.flatMap((file) =>
			inspectCoreFile(file, repositoryRoot),
		);

		expect(coreFiles.length).toBeGreaterThan(0);
		expect(violations).toEqual([]);
	});
});
