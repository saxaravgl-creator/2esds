import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function readPluginSource(): string {
	return readFileSync(
		join(__dirname, "..", "..", "src", "app", "lifecycle", "plugin.ts"),
		"utf8",
	);
}

describe("package D plugin wiring", () => {
	it("constructs NoteStylingService before registering navigation actions", () => {
		const source = readPluginSource();
		const construction = source.indexOf("new NoteStylingService(");
		const registration = source.indexOf("registerNavigationActions(");
		expect(construction).toBeGreaterThan(-1);
		expect(registration).toBeGreaterThan(-1);
		expect(construction).toBeLessThan(registration);
	});

	it("passes the constructed NoteStylingService into registerNavigationActions", () => {
		const source = readPluginSource();
		const registration = source.indexOf("registerNavigationActions(");
		expect(registration).toBeGreaterThan(-1);
		const callArgs = source.slice(registration, source.indexOf(");", registration));
		expect(callArgs).toContain("this.noteStyling");
		expect(callArgs).not.toContain("?? undefined");
	});
	it("reveals the existing or newly created library leaf and reports open failures", () => {
		const source = readPluginSource();
		expect(source).toContain("workspace.getLeavesOfType(ESDS_VIEW_TYPE)");
		expect(source).toContain("workspace.revealLeaf(leaf)");
		expect(source).toContain("2ESDS could not open its library view");
		expect(source).toContain('id: "esds-open-main"');
	});

});
