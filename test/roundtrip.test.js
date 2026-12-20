import { FontFlux, initWoff2 } from '../src/lib/font-flux-js/font-flux-js.js';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dialogs from '../src/controls/dialogs/dialogs.js';
import * as fileIO from '../src/project_editor/file_io.js';
import { setCurrentProjectEditor } from '../src/app/main.js';
import { ioFont_exportFont, shouldExportItem } from '../src/formats_io/otf/font_export.js';
import { ioFont_importFont } from '../src/formats_io/otf/font_import.js';
import { importGlyphrProjectFromText } from '../src/project_editor/import_project.js';
import { ProjectEditor } from '../src/project_editor/project_editor.js';
import { projects as sampleProjects } from '../src/samples/samples.js';
import { serializeFontSource } from '../src/formats_io/ffjs_helper.js';
import { makeSettingsTabContentProject } from '../src/pages/settings_project.js';
import { validateSingleFileInput } from '../src/formats_io/validate_file_input.js';

describe('Source-preserving exports', () => {
	beforeEach(() => {
		vi.spyOn(dialogs, 'showToast').mockImplementation(() => {});
	});
	afterEach(() => vi.restoreAllMocks());

	it.each(['BungeeTint-Regular.ttf', 'Inter_18pt-Regular.ttf', 'fira.ttf'])(
		'round-trips %s through an opted-in project save',
		async (name) => {
			const bytes = new Uint8Array(fs.readFileSync(path.join('test', 'sample fonts', name))).buffer;
			const input = FontFlux.open(bytes);
			const project = await ioFont_importFont(input, true, 'ttf', bytes);
			const editor = new ProjectEditor({ project });
			setCurrentProjectEditor(editor);
			const save = vi.spyOn(fileIO, 'saveTextFile').mockResolvedValue(undefined);
			project.settings.font.description = 'New description';
			await editor.saveProjectFile();
			expect(JSON.parse(save.mock.calls[0][1]).sourceFont).toBeUndefined();
			const tab = makeSettingsTabContentProject();
			document.body.appendChild(tab);
			const checkbox = tab.querySelector('#include-original-font');
			if (!(checkbox instanceof HTMLInputElement)) throw new Error('Missing source checkbox');
			checkbox.click();
			tab.remove();
			expect(project.sourceFont.includeInSave).toBe(true);
			await editor.saveProjectFile();
			const restored = importGlyphrProjectFromText(save.mock.calls[1][1]);
			expect(restored.sourceFont.includeInSave).toBe(true);
			setCurrentProjectEditor(new ProjectEditor({ project: restored }));
			const output = FontFlux.open(await ioFont_exportFont('ttf', true));
			expect(output.info.description).toBe('New description');
			expect(output.glyphs.length).toBe(input.glyphs.length);
			expect(Object.keys(output.tables).sort()).toEqual(Object.keys(input.tables).sort());
		},
		90000
	);

	async function openSource(format = 'ttf') {
		if (format === 'woff2') await initWoff2();
		const source = FontFlux.create({ family: 'Example' });
		source.setInfo({
			fsType: 260,
			achVendID: 'TEST',
			sampleText: 'Example text',
			lineGap: 0,
			created: '2020-04-01T00:00:00.000Z',
			fsSelection: 64,
			typographicFamily: 'Example Family',
			postScriptName: 'CustomName',
		});
		source.addGlyph({
			name: 'A',
			unicode: 65,
			advanceWidth: 600,
			contours: FontFlux.svgToContours('M10 0 L300 712 L590 0 Z'),
		});
		source.addGlyph({ name: 'unencoded', advanceWidth: 317 });
		const bytes = source.export({ format });
		const file = new File([bytes], `example.${format}`);
		const input = await new Promise((resolve) => validateSingleFileInput(file, resolve));
		const project = await ioFont_importFont(input.content, true, input.fileSuffix, input.fontBytes);
		setCurrentProjectEditor(new ProjectEditor({ project }));
		return project;
	}

	it.each(['otf', 'ttf', 'woff', 'woff2'])(
		'preserves untouched %s data across repeated edits',
		async (format) => {
			const project = await openSource(format);
			const original = FontFlux.open(project.sourceFont.bytes);
			expect(project.settings.font.lineGap).toBe(0);
			project.settings.font.description = 'First edit';
			project.settings.font.capHeight = 733;
			project.settings.font.xHeight = 555;
			const first = FontFlux.open(await ioFont_exportFont(format, true));
			expect(first.info.description).toBe('First edit');
			expect(first.tables['OS/2']).toMatchObject({ sCapHeight: 733, sxHeight: 555 });
			expect(first.info.postScriptName).toBe('CustomName');
			expect(first.info.typographicFamily).toBe('Example Family');
			expect(first.glyphs.map((g) => g.advanceWidth)).toEqual(
				original.glyphs.map((g) => g.advanceWidth)
			);
			project.settings.font.description = '';
			project.settings.font.family = 'Renamed';
			project.settings.font.style = 'Bold';
			project.settings.font.weight = 700;
			const second = FontFlux.open(await ioFont_exportFont(format, true));
			expect(second.info.description).toBeUndefined();
			expect(second.info.familyName).toBe('Renamed');
			expect(second.info.typographicFamily).toBeUndefined();
			expect(second.info.postScriptName).toBe('Renamed-Bold');
			expect(second.info.fsSelection).toBe(32);
			expect(second.info.macStyle).toBe(1);
			expect(FontFlux.open(project.sourceFont.bytes).info.familyName).toBe('Example');
		}
	);

	it('keeps the attachment out of snapshots and never treats saved glyph edits as original', async () => {
		const project = await openSource();
		project.sourceFont.includeInSave = true;
		expect(project.save().sourceFont).toBeUndefined();
		project.settings.font.designer = 'Example designer';
		const saved = project.save();
		saved.sourceFont = serializeFontSource(project.sourceFont);
		const reopened = importGlyphrProjectFromText(JSON.stringify(saved));
		setCurrentProjectEditor(new ProjectEditor({ project: reopened }));
		const metadataOnly = FontFlux.open(await ioFont_exportFont('ttf', true));
		expect(metadataOnly.info.designer).toBe('Example designer');
		expect(metadataOnly.glyphs.some((g) => g.advanceWidth === 317)).toBe(true);
		saved.glyphs['glyph-0x41'].advanceWidth = 819;
		const edited = importGlyphrProjectFromText(JSON.stringify(saved));
		edited.resetSessionStateForAllItems();
		setCurrentProjectEditor(new ProjectEditor({ project: edited }));
		const rebuilt = FontFlux.open(await ioFont_exportFont('ttf', true));
		expect(rebuilt.glyphs.find((g) => g.unicode === 65).advanceWidth).toBe(819);
		expect(rebuilt.info).toMatchObject({
			fsType: 260,
			achVendID: 'TEST',
			sampleText: 'Example text',
			created: '2020-04-01T00:00:00.000Z',
		});
	});

	it('does not hide an outline edit after saving, and can preserve again after undo', async () => {
		const project = await openSource();
		const point = project.glyphs['glyph-0x41'].shapes[0].pathPoints[0].p;
		const originalX = point.x;
		point.x += 40;
		project.resetSessionStateForAllItems();
		const rebuilt = FontFlux.open(await ioFont_exportFont('ttf', true));
		const a = rebuilt.glyphs.find((g) => g.unicode === 65);
		expect(a.contours.flat().some((p) => p.x === originalX + 40)).toBe(true);
		point.x = originalX;
		const restored = FontFlux.open(await ioFont_exportFont('ttf', true));
		expect(restored.glyphs.some((g) => g.advanceWidth === 317)).toBe(true);
	});

	it('respects range exclusions, export switches and format conversion', async () => {
		const project = await openSource();
		project.settings.app.exportKerning = false;
		const rebuilt = FontFlux.open(await ioFont_exportFont('ttf', true));
		expect(rebuilt.glyphs.some((g) => g.advanceWidth === 317)).toBe(false);
		project.settings.app.exportKerning = true;
		const converted = FontFlux.open(await ioFont_exportFont('woff', true));
		expect(converted.info.fsType).toBe(260);
		project.settings.project.characterRanges.find((range) =>
			range.isWithinRange(65)
		).enabled = false;
		const subset = FontFlux.open(await ioFont_exportFont('ttf', true));
		expect(subset.glyphs.some((g) => g.unicode === 65)).toBe(false);
	});

	it('opens projects with an invalid attachment without losing metadata', async () => {
		const project = await openSource();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const reopened = importGlyphrProjectFromText({
				...project.save(),
				sourceFont: { version: 2 },
			});
			expect(reopened.sourceFont).toBeUndefined();
			expect(warn).toHaveBeenCalled();
			expect(reopened.importedFontMetadata.fsType).toBe(260);
		} finally {
			warn.mockRestore();
		}
	});
});

/**
 * Round trip test: Import -> Export -> Import
 *
 * This verifies that a binary font survives a full Glyphr Studio import /
 * export cycle without losing data. It compares the ORIGINAL font binary to
 * the ROUND-TRIPPED font binary (both read with FontFlux), which is the most
 * direct measure of "what goes in and what comes out" of Glyphr Studio.
 *
 * Two differences are expected and are NOT data loss:
 *   1. Control characters (code points below U+0020) are imported into a
 *      hidden / disabled character range and are intentionally not re-exported.
 *   2. Contour start points may be rotated by one vertex (a behavior of the
 *      svg-to-bezier import dependency) and a redundant coincident closing
 *      point may be added on export. Neither changes the rendered geometry, so
 *      the test compares the *set* of on-curve points (rotation independent)
 *      and only requires that every original on-curve point is preserved.
 */

/**
 * Collects the set of on-curve points (the segment end points) of a FontFlux
 * glyph's contours, rounded to the nearest unit. Off-curve control points are
 * ignored because contour rotation / quad->cubic conversion can legitimately
 * move them.
 *
 * TrueType glyphs return raw points as `{ x, y, onCurve }`; off-curve points
 * are flagged with `onCurve === false` and must be skipped. Cubic (OTF) glyphs
 * return commands as `{ type, x, y, x1, y1, x2, y2 }` where `x, y` is the
 * on-curve anchor and the control points live in separate `x1..y2` fields, so
 * only the anchors are counted here.
 *
 * @param {Array} contours - FontFlux contours
 * @param {Object} [options]
 * @param {boolean} [options.excludeDegenerate] - When true, on-curve points
 *   that belong to a degenerate single-anchor contour (a zero-area `M x y Z`)
 *   are excluded. Glyphr Studio drops these noise contours on export, which is
 *   correct behavior, so they should not be required to survive the round trip.
 * @returns {Set<string>} - Set of "x,y" on-curve point strings
 */
function onCurvePointSet(contours, { excludeDegenerate = false } = {}) {
	const points = new Set();
	if (!contours) return points;
	contours.forEach((contour) => {
		const onCurve = [];
		contour.forEach((command) => {
			if (command.onCurve === false) return; // TrueType off-curve control point
			if (command.x === undefined || command.y === undefined) return;
			onCurve.push(`${Math.round(command.x)},${Math.round(command.y)}`);
		});
		// A degenerate contour has a single on-curve anchor (zero area).
		if (excludeDegenerate && onCurve.length <= 1) return;
		onCurve.forEach((point) => points.add(point));
	});
	return points;
}

/**
 * Returns the minimum x of a single cubic Bézier segment, accounting for the
 * curve's interior extrema (a curve can bulge left of both of its anchor
 * points, so simply taking the anchors would overstate the left edge).
 * @param {number} x0 - Start anchor x
 * @param {number} x1 - First control point x
 * @param {number} x2 - Second control point x
 * @param {number} x3 - End anchor x
 * @returns {number} - Minimum x reached by the segment
 */
function cubicSegmentMinX(x0, x1, x2, x3) {
	let min = Math.min(x0, x3);
	// B'(t) = 0  ->  A t^2 + B t + C = 0
	const A = x3 - 3 * x2 + 3 * x1 - x0;
	const B = 2 * (x2 - 2 * x1 + x0);
	const C = x1 - x0;
	const roots = [];
	if (Math.abs(A) < 1e-9) {
		if (Math.abs(B) > 1e-9) roots.push(-C / B);
	} else {
		const disc = B * B - 4 * A * C;
		if (disc >= 0) {
			const s = Math.sqrt(disc);
			roots.push((-B + s) / (2 * A), (-B - s) / (2 * A));
		}
	}
	for (const t of roots) {
		if (t > 0 && t < 1) {
			const mt = 1 - t;
			const x = mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
			min = Math.min(min, x);
		}
	}
	return min;
}

/**
 * Computes the true left edge (minimum rendered x) of a FontFlux glyph's
 * outline. This is the value the `hmtx` left side bearing must equal for the
 * glyph to sit in the correct horizontal position; a disagreement makes
 * rasterizers (e.g. Windows GDI) shift the glyph by (xMin - lsb) without
 * touching advance widths or on-curve geometry. Cubic (OTF) commands are
 * evaluated with their interior extrema; line/move points are taken directly.
 * @param {Array} contours - FontFlux contours (cubic command format)
 * @returns {number|null} - Minimum rendered x, or null for an empty glyph
 */
function outlineMinX(contours) {
	if (!contours) return null;
	let min = Infinity;
	contours.forEach((contour) => {
		let prevX;
		contour.forEach((command) => {
			if (command.x === undefined) return;
			if (command.type === 'C' && prevX !== undefined) {
				min = Math.min(min, cubicSegmentMinX(prevX, command.x1, command.x2, command.x));
			} else {
				min = Math.min(min, command.x);
			}
			prevX = command.x;
		});
	});
	return min === Infinity ? null : min;
}

/**
 * Collects glyphs whose `hmtx` left side bearing disagrees with their outline's
 * true left edge by more than a rounding tolerance. An empty list means every
 * glyph is positioned consistently with its advance width and outline. This is
 * the check that catches a left-side-bearing regression (e.g. lsb defaulting to
 * 0 while the glyph overhangs to a negative xMin), which leaves advance widths
 * and on-curve geometry untouched and therefore slips past every other check.
 * @param {Map<number, Object>} byUnicode - code point -> FontFlux glyph
 * @param {Object} [options]
 * @param {number} [options.tolerance] - Allowed |lsb - xMin| (default 1, for
 *   coordinate rounding)
 * @param {(unicode: number) => string} [options.hex] - code point formatter
 * @returns {string[]} - Human-readable mismatch descriptions
 */
function leftSideBearingMismatches(byUnicode, { tolerance = 1, hex } = {}) {
	const format = hex || ((u) => `U+${u.toString(16).toUpperCase().padStart(4, '0')}`);
	const mismatches = [];
	for (const [unicode, glyph] of byUnicode) {
		if (glyph.leftSideBearing === undefined || glyph.leftSideBearing === null) continue;
		const minX = outlineMinX(glyph.contours);
		if (minX === null) continue; // empty glyph (e.g. space): lsb is irrelevant
		if (Math.abs(glyph.leftSideBearing - minX) > tolerance) {
			mismatches.push(
				`${format(unicode)}: lsb ${glyph.leftSideBearing} vs outline xMin ${Math.round(minX)}`
			);
		}
	}
	return mismatches;
}

/**
 * Builds a sorted multiset of kerning values from a FontFlux font. Glyph names
 * are intentionally ignored because the source font may store numeric glyph
 * names while Glyphr Studio re-exports proper Unicode glyph names; only the
 * pair values matter for fidelity.
 *
 * FontFlux 2.6.0 stores kerning in two places: flat individual pairs on
 * `font.kerning` (GPOS PairPos format 1 / legacy `kern`) and class-based
 * kerning on `font.data.kerningClasses` (GPOS PairPos format 2). A single
 * class pair `{ left: '@L', right: '@R', value }` expands to
 * `members(L) x members(R)` individual pairs, so both sources are expanded to
 * a flat list of values here. This keeps the comparison partition-independent:
 * whether a given pair is represented as a flat pair or inside a class subtable
 * is an internal encoding detail that may legitimately change across a round
 * trip.
 *
 * @param {Object} font - A FontFlux font
 * @returns {string[]} - Sorted list of expanded kerning values
 */
function kerningValueMultiset(font) {
	return expandKerningValues(font).sort();
}

/**
 * Resolves a kern class pair reference (`'@className'`) to its member glyph
 * names, or returns the single glyph name when the reference is not a class.
 * @param {string} ref - Pair side reference (e.g. '@kern_L0' or a glyph name)
 * @param {Object} classMap - Map of className -> [member glyph names]
 * @returns {string[]} - Member glyph names
 */
function resolveKernClassMembers(ref, classMap) {
	if (typeof ref === 'string' && ref.startsWith('@')) {
		return classMap[ref.slice(1)] || [];
	}
	return [ref];
}

/**
 * Expands every kerning pair a FontFlux font represents - both flat
 * `font.kerning` pairs and class-based `font.data.kerningClasses` pairs - into
 * a flat array of stringified values (one entry per resolved individual pair).
 * @param {Object} font - A FontFlux font
 * @returns {string[]} - Unsorted list of expanded kerning values
 */
function expandKerningValues(font) {
	const values = [];
	(font.kerning || []).forEach((pair) => values.push(String(pair.value)));
	const classEntries = font.data && font.data.kerningClasses;
	if (Array.isArray(classEntries)) {
		classEntries.forEach((entry) => {
			const leftClasses = entry.leftClasses || {};
			const rightClasses = entry.rightClasses || {};
			(entry.pairs || []).forEach((pair) => {
				const leftMembers = resolveKernClassMembers(pair.left, leftClasses);
				const rightMembers = resolveKernClassMembers(pair.right, rightClasses);
				const count = leftMembers.length * rightMembers.length;
				for (let i = 0; i < count; i++) values.push(String(pair.value));
			});
		});
	}
	return values;
}

/**
 * Runs a font binary through one Glyphr Studio import -> export cycle.
 * @param {ArrayBuffer} arrayBuffer - Source font binary
 * @returns {Promise<ArrayBuffer>} - Exported font binary
 */
async function roundTripThroughGlyphrStudio(arrayBuffer) {
	const project = await ioFont_importFont(FontFlux.open(arrayBuffer), true);
	const editor = new ProjectEditor({ project });
	setCurrentProjectEditor(editor);
	return await ioFont_exportFont('otf', true);
}

describe('Font Round Trip Tests', () => {
	it('Round trip: Oblegg font - import -> export -> import preserves all data', async () => {
		const fontFileName = 'ObleggExtendedTestRegular.otf';
		const fontPath = path.resolve(__dirname, '../src/formats_io/otf/tests', fontFileName);
		expect(fs.existsSync(fontPath), `Font file not found: ${fontPath}`).toBe(true);

		const arrayBuffer = new Uint8Array(fs.readFileSync(fontPath)).buffer;

		const original = FontFlux.open(arrayBuffer);
		const exportedBuffer = await roundTripThroughGlyphrStudio(arrayBuffer);
		expect(exportedBuffer instanceof ArrayBuffer).toBe(true);
		const roundTripped = FontFlux.open(exportedBuffer);

		// --- Font-level metadata ---------------------------------------------
		expect(roundTripped.info.familyName).toEqual(original.info.familyName);
		expect(roundTripped.info.unitsPerEm).toEqual(original.info.unitsPerEm);

		// --- Glyph coverage --------------------------------------------------
		// Map both fonts by Unicode code point.
		const originalByUnicode = new Map();
		original.glyphs.forEach((g) => {
			if (g.unicode !== undefined && g.unicode !== null) originalByUnicode.set(g.unicode, g);
		});
		const roundTripByUnicode = new Map();
		roundTripped.glyphs.forEach((g) => {
			if (g.unicode !== undefined && g.unicode !== null) roundTripByUnicode.set(g.unicode, g);
		});

		// Every original glyph that is NOT a control character must survive the
		// round trip. Control characters (below U+0020, except the .notdef at
		// U+0000) are intentionally dropped on export.
		const droppedNonControl = [];
		for (const [unicode] of originalByUnicode) {
			if (unicode !== 0 && unicode < 0x20) continue; // control char, by design
			if (!roundTripByUnicode.has(unicode)) {
				droppedNonControl.push(`U+${unicode.toString(16).toUpperCase().padStart(4, '0')}`);
			}
		}
		expect(droppedNonControl, 'Non-control glyphs must not be dropped').toEqual([]);

		// --- Geometry and advance widths -------------------------------------
		const geometryLoss = [];
		const advanceMismatch = [];
		for (const [unicode, og] of originalByUnicode) {
			const rg = roundTripByUnicode.get(unicode);
			if (!rg) continue; // skip the by-design dropped control chars

			// Advance widths must be preserved exactly.
			if (og.advanceWidth !== rg.advanceWidth) {
				advanceMismatch.push(
					`U+${unicode.toString(16).toUpperCase().padStart(4, '0')}: ${og.advanceWidth} -> ${
						rg.advanceWidth
					}`
				);
			}

			// Every original on-curve point must be present after the round trip.
			const originalPoints = onCurvePointSet(og.contours);
			const roundTripPoints = onCurvePointSet(rg.contours);
			let missing = 0;
			for (const point of originalPoints) {
				if (!roundTripPoints.has(point)) missing++;
			}
			if (missing > 0) {
				geometryLoss.push(
					`U+${unicode
						.toString(16)
						.toUpperCase()
						.padStart(4, '0')}: ${missing} on-curve points lost`
				);
			}
		}
		expect(advanceMismatch, 'Advance widths must be preserved').toEqual([]);
		expect(geometryLoss, 'On-curve geometry must be preserved').toEqual([]);

		// --- Left side bearings ----------------------------------------------
		// The hmtx left side bearing must agree with each glyph's actual left
		// edge. A mismatch shifts the glyph horizontally in the rasterizer
		// without changing advance widths or on-curve geometry, so it is
		// invisible to the checks above.
		expect(
			leftSideBearingMismatches(roundTripByUnicode),
			'Left side bearings must match outline xMin'
		).toEqual([]);

		// --- Kerning ---------------------------------------------------------
		// The expanded multiset of kerning values must match (names may be
		// remapped from numeric to Unicode glyph names, so values are what
		// matter). FontFlux may encode a given pair as either a flat pair or a
		// class subtable, and that partition can legitimately change across a
		// round trip, so compare the fully expanded value multisets rather than
		// the raw `font.kerning` length.
		expect(kerningValueMultiset(roundTripped)).toEqual(kerningValueMultiset(original));
	});

	it('Round trip is idempotent - a second cycle changes nothing', async () => {
		const fontFileName = 'ObleggExtendedTestRegular.otf';
		const fontPath = path.resolve(__dirname, '../src/formats_io/otf/tests', fontFileName);
		const arrayBuffer = new Uint8Array(fs.readFileSync(fontPath)).buffer;

		const firstPass = await roundTripThroughGlyphrStudio(arrayBuffer);
		const secondPass = await roundTripThroughGlyphrStudio(firstPass);

		const first = FontFlux.open(firstPass);
		const second = FontFlux.open(secondPass);

		// Glyph count, kerning count, and total on-curve point counts should be
		// stable once the font has been through Glyphr Studio once (no drift).
		const countPoints = (font) => {
			let n = 0;
			font.glyphs.forEach((g) => {
				if (g.contours)
					g.contours.forEach((c) =>
						c.forEach((cmd) => {
							if (cmd.x !== undefined) n++;
						})
					);
			});
			return n;
		};

		expect(second.glyphs.length).toEqual(first.glyphs.length);
		expect(second.kerning.length).toEqual(first.kerning.length);
		expect(countPoints(second)).toEqual(countPoints(first));
	}, 15000);
});

/**
 * Real-world sample fonts kept in `test/sample fonts/`. Each is run through one
 * Glyphr Studio import -> export cycle and compared (via FontFlux) to the
 * original binary. Per-font tolerances capture verified, expected behavior so
 * the suite acts as a regression guard:
 *
 *   - `excludeDegenerate`: the font contains degenerate single-point contours
 *     (zero-area `M x y Z`) that Glyphr Studio correctly drops on export.
 *   - `kerningExact`: require the kerning value multiset to match exactly. Set
 *     false when the font has kern pairs that reference glyphs without a Unicode
 *     code point (e.g. ligatures); Glyphr Studio cannot kern those, so they are
 *     intentionally dropped.
 *   - `allowDiffInRange`: a `[lo, hi]` code-point range within which advance /
 *     geometry differences are tolerated. Previously needed for the
 *     font-flux-js Mac Roman cmap conflation bug (confined to 0x80-0xFF), which
 *     was fixed in font-flux-js 2.4.23 — no font currently needs it, but the
 *     mechanism is retained as a guard for future regressions.
 *
 * Skipped on purpose (unsupported by Glyphr Studio or out of scope here):
 * color fonts (EmojiOneColor.otf, Multicoloure-SVGinOT.ttf, Reinebow-SVGinOT.ttf,
 * BungeeTint-Regular.ttf, noto-cff2_colr_1-online-test.otf), variable fonts
 * (AdobeVFPrototype-online-test.otf, SegUIVar-test.ttf), font collections
 * (cambria-test.ttc, msgothic-test.ttc), and fira.ttf (~850k kern pairs — too
 * large to round-trip within a reasonable test runtime).
 */
const SAMPLE_FONT_TESTS = [
	{ file: 'mtextra.ttf', family: 'MT Extra', kerningExact: true },
	{ file: 'oblegg.ttf', family: 'Oblegg', kerningExact: true },
	{ file: 'oblegg.otf', family: 'Oblegg', kerningExact: true },
	{ file: 'oblegg.woff', family: 'Oblegg', kerningExact: true },
	{ file: 'noto.ttf', family: 'Noto Sans Symbols 2', kerningExact: true },
	{ file: 'cour-test.ttf', family: 'Courier New', kerningExact: true, excludeDegenerate: true },
	{ file: 'consola-test.ttf', family: 'Consolas', kerningExact: true, excludeDegenerate: true },
	{ file: 'arial-test.ttf', family: 'Arial', kerningExact: false },
	{
		file: 'ARIALN-test.TTF',
		family: 'Arial Narrow',
		kerningExact: false,
		excludeDegenerate: true,
	},
];

describe('Font Round Trip Tests - sample fonts', () => {
	for (const cfg of SAMPLE_FONT_TESTS) {
		it(`Round trip: ${cfg.file} preserves glyph coverage, geometry, advances${
			cfg.kerningExact ? ' and kerning' : ''
		}`, async () => {
			const fontPath = path.resolve(__dirname, 'sample fonts', cfg.file);
			expect(fs.existsSync(fontPath), `Font file not found: ${fontPath}`).toBe(true);
			const arrayBuffer = new Uint8Array(fs.readFileSync(fontPath)).buffer;

			const original = FontFlux.open(arrayBuffer);
			const exportedBuffer = await roundTripThroughGlyphrStudio(arrayBuffer);
			expect(exportedBuffer instanceof ArrayBuffer).toBe(true);
			const roundTripped = FontFlux.open(exportedBuffer);

			// --- Font-level metadata -----------------------------------------
			expect(roundTripped.info.familyName).toEqual(cfg.family);
			expect(roundTripped.info.familyName).toEqual(original.info.familyName);
			expect(roundTripped.info.unitsPerEm).toEqual(original.info.unitsPerEm);

			// Map both fonts by Unicode code point.
			const originalByUnicode = new Map();
			original.glyphs.forEach((g) => {
				if (g.unicode !== undefined && g.unicode !== null) originalByUnicode.set(g.unicode, g);
			});
			const roundTripByUnicode = new Map();
			roundTripped.glyphs.forEach((g) => {
				if (g.unicode !== undefined && g.unicode !== null) roundTripByUnicode.set(g.unicode, g);
			});

			const inAllowedRange = (unicode) =>
				cfg.allowDiffInRange &&
				unicode >= cfg.allowDiffInRange[0] &&
				unicode <= cfg.allowDiffInRange[1];
			const hex = (unicode) => `U+${unicode.toString(16).toUpperCase().padStart(4, '0')}`;

			// --- Glyph coverage ----------------------------------------------
			// Non-control glyphs must survive. Unicode control characters are
			// dropped by design: C0 controls (< U+0020, including U+0000 which
			// OpenType reserves as the unmapped .notdef glyph at index 0), DEL
			// (U+007F), and C1 controls (U+0080-U+009F). Code points in an
			// allowed-diff range are exempt.
			const isControl = (u) => u < 0x20 || u === 0x7f || (u >= 0x80 && u <= 0x9f);
			const droppedNonControl = [];
			for (const [unicode] of originalByUnicode) {
				if (isControl(unicode)) continue;
				if (inAllowedRange(unicode)) continue;
				if (!roundTripByUnicode.has(unicode)) droppedNonControl.push(hex(unicode));
			}
			expect(droppedNonControl, 'Non-control glyphs must not be dropped').toEqual([]);

			// --- Geometry and advance widths ---------------------------------
			const geometryLoss = [];
			const advanceMismatch = [];
			for (const [unicode, og] of originalByUnicode) {
				const rg = roundTripByUnicode.get(unicode);
				if (!rg) continue;
				if (inAllowedRange(unicode)) continue;

				if (og.advanceWidth !== rg.advanceWidth) {
					advanceMismatch.push(`${hex(unicode)}: ${og.advanceWidth} -> ${rg.advanceWidth}`);
				}

				const opts = { excludeDegenerate: cfg.excludeDegenerate };
				const originalPoints = onCurvePointSet(og.contours, opts);
				const roundTripPoints = onCurvePointSet(rg.contours);
				let missing = 0;
				for (const point of originalPoints) {
					if (!roundTripPoints.has(point)) missing++;
				}
				if (missing > 0) geometryLoss.push(`${hex(unicode)}: ${missing} on-curve points lost`);
			}
			expect(advanceMismatch, 'Advance widths must be preserved').toEqual([]);
			expect(geometryLoss, 'On-curve geometry must be preserved').toEqual([]);

			// --- Left side bearings ------------------------------------------
			// The hmtx left side bearing must track each glyph's true left edge.
			// When it does not, the rasterizer shifts the glyph horizontally
			// (Windows shifts by xMin - lsb) while leaving advance widths and
			// on-curve geometry untouched, so this is the only check that sees
			// such a regression.
			expect(
				leftSideBearingMismatches(roundTripByUnicode, { hex }),
				'Left side bearings must match outline xMin'
			).toEqual([]);

			// --- Kerning -----------------------------------------------------
			if (cfg.kerningExact) {
				expect(kerningValueMultiset(roundTripped)).toEqual(kerningValueMultiset(original));
			}
		}, 60000);
	}
});

/**
 * Reads a sample project file (`.gs2` / `.json`) from `src/samples/` as text.
 * @param {string} file - File name within `src/samples/`
 * @returns {string} - Raw file contents
 */
function loadSampleProjectText(file) {
	return fs.readFileSync(path.resolve(__dirname, '../src/samples', file), 'utf8');
}

/**
 * Loads a Glyphr Studio project (modern `.gs2`/`.json` text or a legacy v1
 * project object), runs it through one OTF export, and re-reads the result with
 * FontFlux. This exercises exactly the path a user hits when they open a `.gs2`
 * file and export a font.
 * @param {string|Object} rawProjectData - Raw project text/object
 * @returns {Promise<{project: Object, font: Object}>} - Loaded project and the
 *   re-imported FontFlux font
 */
async function exportSampleProjectAndReimport(rawProjectData) {
	// importGlyphrProjectFromText reads the current editor for system-guide
	// visibility, so a placeholder editor must exist before loading.
	setCurrentProjectEditor(new ProjectEditor());
	const project = importGlyphrProjectFromText(rawProjectData);
	const editor = new ProjectEditor({ project });
	setCurrentProjectEditor(editor);
	const exportedBuffer = await ioFont_exportFont('otf', true);
	return { project, font: FontFlux.open(exportedBuffer) };
}

/**
 * Mirrors the export's glyph-selection logic to find which code points a
 * project intends to export. Walks every enabled character range, dedupes, and
 * applies `shouldExportItem`. Returns both the full exportable set and the
 * subset that actually carries outlines (`shapes.length > 0`) - the latter are
 * the glyphs that must survive export, since they represent real geometry.
 * @param {Object} project - A GlyphrStudioProject
 * @returns {{all: Set<number>, withShapes: Set<number>}} - Exportable code points
 */
function projectExportableCodePoints(project) {
	const all = new Set();
	const withShapes = new Set();
	const seen = new Set();
	project.settings.project.characterRanges.forEach((range) => {
		if (!range.enabled) return;
		range.getMemberIDs().forEach((hexID) => {
			if (seen.has(hexID)) return;
			seen.add(hexID);
			const item = project.getItem(`glyph-${hexID}`);
			if (item && shouldExportItem(item)) {
				const codePoint = parseInt(hexID);
				all.add(codePoint);
				if (item.shapes && item.shapes.length > 0) withShapes.add(codePoint);
			}
		});
	});
	return { all, withShapes };
}

/**
 * Glyphr Studio native sample projects kept in `src/samples/`. Each is loaded
 * (modern `.gs2`/`.json` JSON, or a legacy v1 project object migrated on import)
 * and run through one OTF export, then re-read with FontFlux. This is the
 * project-side counterpart to the binary round-trip tests above and guards the
 * same export path (`font_export.js` / `gpos.js`) against regressions such as
 * dropped glyphs or lost kerning.
 *
 *   - `.gs2` / `.json`: current v2 schema, loaded directly as JSON text.
 *   - `.js`: legacy v1 schema objects (`projectsettings`, `versionnum`, ...),
 *     migrated to v2 by `importGlyphrProjectFromText` on load.
 */
const SAMPLE_PROJECT_TESTS = [
	{ name: 'oblegg.gs2', getData: () => loadSampleProjectText('oblegg.gs2') },
	{ name: 'boolean_tests.gs2', getData: () => loadSampleProjectText('boolean_tests.gs2') },
	{
		name: 'simpleExampleProject.json',
		getData: () => loadSampleProjectText('simpleExampleProject.json'),
	},
	{ name: 'modegg.js (v1)', getData: () => sampleProjects.modegg },
	{ name: 'california_gothic.js (v1)', getData: () => sampleProjects.californiaGothic },
	{ name: 'merriweather_sans.js (v1)', getData: () => sampleProjects.merriweatherSans },
];

describe('Project Round Trip Tests - sample projects (.gs2)', () => {
	for (const cfg of SAMPLE_PROJECT_TESTS) {
		it(`Round trip: ${cfg.name} - load -> export -> re-import preserves glyphs and kerning`, async () => {
			const { project, font } = await exportSampleProjectAndReimport(cfg.getData());
			const { all, withShapes } = projectExportableCodePoints(project);

			// Map the re-imported font by Unicode code point.
			const fontByUnicode = new Map();
			font.glyphs.forEach((g) => {
				if (g.unicode !== undefined && g.unicode !== null) fontByUnicode.set(g.unicode, g);
			});
			const hex = (unicode) => `U+${unicode.toString(16).toUpperCase().padStart(4, '0')}`;

			// --- Glyph coverage ----------------------------------------------
			// Every project glyph that carries outlines must appear in the
			// exported font. A failure here means glyphs were silently dropped
			// (e.g. by colliding export names).
			const dropped = [];
			for (const codePoint of withShapes) {
				if (!fontByUnicode.has(codePoint)) dropped.push(hex(codePoint));
			}
			expect(dropped, 'Glyphs with outlines must not be dropped on export').toEqual([]);

			// --- Kerning -----------------------------------------------------
			// Permute the project's kern groups into pairs, keep only those whose
			// left and right are both exportable code points (the only pairs the
			// font can actually represent), and compare the value multiset to the
			// re-imported font's kerning.
			const expectedKern = project
				.makeCollectionOfKernPairs()
				.filter(
					(pair) =>
						typeof pair.left === 'string' &&
						typeof pair.right === 'string' &&
						typeof pair.value === 'number' &&
						all.has(parseInt(pair.left)) &&
						all.has(parseInt(pair.right))
				)
				.map((pair) => String(pair.value))
				.sort();
			expect(kerningValueMultiset(font), 'Kerning must be preserved on export').toEqual(
				expectedKern
			);
		}, 60000);
	}
});

/**
 * Font-level metadata round trip. The glyph / kerning tests above only checked
 * `familyName` and `unitsPerEm`, which let a real bug (PANOSE never being
 * written to the exported OS/2 table) slip through. This suite loads a sample
 * project, sets every user-surfaced metadata field the OTF format can carry,
 * exports, re-reads the font, and asserts each value survived.
 */
describe('Font Metadata Round Trip Tests', () => {
	it('preserves PANOSE, names, weight, italic angle, and underline metrics on OTF export', async () => {
		setCurrentProjectEditor(new ProjectEditor());
		const project = importGlyphrProjectFromText(loadSampleProjectText('oblegg.gs2'));

		const f = project.settings.font;
		f.style = 'Bold Italic';
		f.version = 'Version 2.5';
		f.copyright = 'Metadata roundtrip copyright';
		f.designer = 'Test Designer';
		f.manufacturer = 'Test Manufacturer';
		f.weight = 700;
		f.italicAngle = -12;
		f.panose = '2 11 6 3 5 4 5 2 3 4';
		f.underlinePosition = -123;
		f.underlineThickness = 45;

		const editor = new ProjectEditor({ project });
		setCurrentProjectEditor(editor);
		const exportedBuffer = await ioFont_exportFont('otf', true);
		const font = FontFlux.open(exportedBuffer);

		// The reported bug: PANOSE was computed but never assigned to the font,
		// so exported fonts always carried all-zero PANOSE data.
		expect(font.info.panose, 'PANOSE must be written to the OS/2 table').toEqual([
			2, 11, 6, 3, 5, 4, 5, 2, 3, 4,
		]);

		// Other surfaced metadata that must not be lost on export.
		expect(font.info.weightClass).toEqual(700);
		expect(Math.round(font.info.italicAngle)).toEqual(-12);
		expect(font.info.underlinePosition).toEqual(-123);
		expect(font.info.underlineThickness).toEqual(45);
		expect(font.info.styleName).toEqual('Bold Italic');
		expect(font.info.version).toContain('2.5');
		expect(font.info.copyright).toEqual('Metadata roundtrip copyright');
		expect(font.info.designer).toEqual('Test Designer');
		expect(font.info.manufacturer).toEqual('Test Manufacturer');
	}, 60000);

	it('normalizes a malformed PANOSE string to ten OS/2 bytes', async () => {
		setCurrentProjectEditor(new ProjectEditor());
		const project = importGlyphrProjectFromText(loadSampleProjectText('oblegg.gs2'));
		// Too few digits, non-numeric junk, and an out-of-range value.
		project.settings.font.panose = '2 x 300';

		const editor = new ProjectEditor({ project });
		setCurrentProjectEditor(editor);
		const exportedBuffer = await ioFont_exportFont('otf', true);
		const font = FontFlux.open(exportedBuffer);

		expect(font.info.panose).toEqual([2, 0, 255, 0, 0, 0, 0, 0, 0, 0]);
	}, 60000);

	it('maps font-stretch to OS/2 usWidthClass and back to the stretch keyword', async () => {
		setCurrentProjectEditor(new ProjectEditor());
		const project = importGlyphrProjectFromText(loadSampleProjectText('oblegg.gs2'));
		project.settings.font.stretch = 'condensed';

		const editor = new ProjectEditor({ project });
		setCurrentProjectEditor(editor);
		const exportedBuffer = await ioFont_exportFont('otf', true);
		const font = FontFlux.open(exportedBuffer);

		// 'condensed' -> usWidthClass 3. Previously this was always 5 (normal).
		expect(font.info.widthClass).toEqual(3);

		// And it must round-trip back into the project as the stretch keyword.
		const reimported = await ioFont_importFont(FontFlux.open(exportedBuffer), true);
		expect(reimported.settings.font.stretch).toEqual('condensed');
	}, 60000);

	it('writes coordinated family, full, and machine-safe PostScript names', async () => {
		setCurrentProjectEditor(new ProjectEditor());
		const project = importGlyphrProjectFromText(loadSampleProjectText('oblegg.gs2'));
		const f = project.settings.font;
		f.family = 'Acme Sans';
		f.style = 'Bold Italic';
		f.weight = 700;
		f.italicAngle = -12;

		const editor = new ProjectEditor({ project });
		setCurrentProjectEditor(editor);
		const exportedBuffer = await ioFont_exportFont('otf', true);
		const font = FontFlux.open(exportedBuffer);

		// Name IDs 1/2 keep the user's family and style.
		expect(font.info.familyName).toEqual('Acme Sans');
		expect(font.info.styleName).toEqual('Bold Italic');
		// Name ID 4: readable full name.
		expect(font.info.fullName).toEqual('Acme Sans Bold Italic');
		// Name ID 6: ASCII, no spaces (FontFlux's fallback would keep the space).
		expect(font.info.postScriptName).toEqual('AcmeSans-BoldItalic');
		expect(font.info.postScriptName).not.toContain(' ');

		// FontFlux 2.7.1 honors explicit fsSelection and head.macStyle; both must
		// be set and agree (bold + italic) so legacy apps style the font right.
		expect(font.info.fsSelection & 0x20, 'fsSelection BOLD bit').toBeTruthy();
		expect(font.info.fsSelection & 0x01, 'fsSelection ITALIC bit').toBeTruthy();
		expect(font.info.macStyle & 0x01, 'macStyle bold bit').toBeTruthy();
		expect(font.info.macStyle & 0x02, 'macStyle italic bit').toBeTruthy();
	}, 60000);

	it('keeps Name ID 2 RIBBI-safe and preserves the true style in Name ID 17', async () => {
		setCurrentProjectEditor(new ProjectEditor());
		const project = importGlyphrProjectFromText(loadSampleProjectText('oblegg.gs2'));
		const f = project.settings.font;
		f.family = 'Acme Sans';
		f.style = 'Light';
		f.weight = 300;
		f.italicAngle = 0;

		const editor = new ProjectEditor({ project });
		setCurrentProjectEditor(editor);
		const exportedBuffer = await ioFont_exportFont('otf', true);
		const font = FontFlux.open(exportedBuffer);

		// Name ID 2 is RIBBI-safe (a non-RIBBI "Light" collapses to "Regular")...
		expect(font.info.styleName).toEqual('Regular');
		// ...while the true style lives in Name ID 17, now emitted by FontFlux 2.7.1.
		expect(font.info.typographicSubfamily).toEqual('Light');
		expect(font.info.weightClass).toEqual(300);
		// A non-bold, non-italic font gets the REGULAR fsSelection bit and no
		// macStyle bits.
		expect(font.info.fsSelection & 0x40, 'fsSelection REGULAR bit').toBeTruthy();
		expect(font.info.macStyle).toEqual(0);

		// And it round-trips: re-importing recovers the real style from Name ID 17.
		const reimported = await ioFont_importFont(FontFlux.open(exportedBuffer), true);
		expect(reimported.settings.font.style).toEqual('Light');
	}, 60000);
});
