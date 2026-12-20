import { arrayBufferToBase64 } from '../common/functions.js';
import { showToast } from '../controls/dialogs/dialogs.js';
import { FontFlux, initWoff2 } from '../lib/font-flux-js/font-flux-js.js';
import { GlyphrStudioProject } from '../project_data/glyphr_studio_project.js';
import { populateFontProject } from './otf/font_import.js';

export function readFontMetadata(font) {
	const { fsType, achVendID, sampleText, created } = font.info;
	const tables = font.tables || {};
	return {
		fsType,
		achVendID,
		sampleText,
		created,
		color: !!(tables.COLR || tables['SVG '] || tables.CBDT || tables.sbix),
		variable: !!tables.fvar,
	};
}

export function setRebuiltFontInfo(font, options, metadata) {
	setInfoFields(font.info, options);
	for (const key of [
		'familyName',
		'styleName',
		'typographicFamily',
		'typographicSubfamily',
		'fullName',
		'postScriptName',
		'fsSelection',
		'macStyle',
		'capHeight',
		'xHeight',
	]) {
		font.info[key] = options[key];
	}
	if (!metadata) return;
	const { fsType, achVendID, sampleText, created } = metadata;
	if (Number.isInteger(fsType) && fsType >= 0 && fsType <= 65535) font.info.fsType = fsType;
	if (typeof achVendID === 'string' && achVendID.length === 4) font.info.achVendID = achVendID;
	if (typeof sampleText === 'string') font.info.sampleText = sampleText;
	if (typeof created === 'string' && Number.isFinite(Date.parse(created)))
		font.info.created = created;
}

// Session flags reset on save. Compare the actual GS representation, not the
// source outlines (which may have been converted or decomposed on import).
async function exportState(project) {
	const { glyphs, components, ligatures, kerning } = project.save();
	const ranges = project.settings.project.characterRanges
		.map(({ begin, end, enabled }) => [begin, end, enabled])
		.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const state = JSON.stringify({ glyphs, components, ligatures, kerning, ranges });
	if (!globalThis.crypto?.subtle) return state;
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
	return arrayBufferToBase64(hash);
}

async function importBaseline(project) {
	return {
		font: { ...project.settings.font },
		showNonCharPoints: project.settings.app.showNonCharPoints,
		state: await exportState(project),
	};
}

export async function captureFontSource(project, bytes, format) {
	project.sourceFont = {
		bytes: bytes.slice(0),
		format,
		includeInSave: false,
		baseline: await importBaseline(project),
	};
}

export function serializeFontSource({ bytes, format }) {
	return { version: 1, format, data: arrayBufferToBase64(bytes) };
}

export function restoreFontSource(source) {
	try {
		const signatures = { otf: 'OTTO', ttf: '\x00\x01\x00\x00', woff: 'wOFF', woff2: 'wOF2' };
		if (source?.version !== 1 || typeof source.data !== 'string') {
			throw new Error('Invalid source font attachment.');
		}
		const binary = atob(source.data);
		if (binary.length < 12 || binary.slice(0, 4) !== signatures[source.format]) {
			throw new Error('Source font does not match its format.');
		}
		const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer;
		return { bytes, format: source.format, includeInSave: true };
	} catch (error) {
		console.warn('Could not restore the original font:', error);
		showToast('Original font unavailable. Exports will be rebuilt from the project.', 7000);
	}
}

const infoFields = {
	version: 'version',
	description: 'description',
	copyright: 'copyright',
	trademark: 'trademark',
	designer: 'designer',
	designerURL: 'designerURL',
	manufacturer: 'manufacturer',
	manufacturerURL: 'vendorURL',
	license: 'license',
	licenseURL: 'licenseURL',
	weight: 'weightClass',
	stretch: 'widthClass',
	italicAngle: 'italicAngle',
	panose: 'panose',
	ascent: 'ascender',
	descent: 'descender',
	lineGap: 'lineGap',
	underlinePosition: 'underlinePosition',
	underlineThickness: 'underlineThickness',
};

function setInfoFields(info, options, changed = undefined) {
	for (const [key, field] of Object.entries(infoFields)) {
		if (!changed || changed(key)) info[field] = options[field === 'vendorURL' ? key : field];
	}
}

function patchMetadata(font, original, current, options) {
	const info = font.info;
	const changed = (key) => original[key] !== current[key];
	setInfoFields(info, options, changed);
	// With unchanged outlines FFJS preserves these OS/2 metrics, not info.capHeight/xHeight.
	const os2 = font.tables['OS/2'];
	if (changed('capHeight')) os2.sCapHeight = options.capHeight;
	if (changed('xHeight')) os2.sxHeight = options.xHeight;

	const styleBitsChanged = changed('weight') || changed('italicAngle');
	if (styleBitsChanged) {
		// Keep non-style bits, including the imported USE_TYPO_METRICS choice.
		info.fsSelection = (info.fsSelection & ~0x61) | (options.fsSelection & 0x61);
		info.macStyle = (info.macStyle & ~3) | options.macStyle;
	}
	if (changed('family') || changed('style') || styleBitsChanged) {
		if (changed('family')) {
			info.familyName = options.familyName;
			info.typographicFamily = options.typographicFamily;
			if (info.wwsFamily) info.wwsFamily = options.familyName;
		}
		if (changed('style') || styleBitsChanged) {
			info.styleName = options.styleName;
			info.typographicSubfamily = options.typographicSubfamily;
			if (info.wwsSubfamily) info.wwsSubfamily = options.typographicSubfamily;
		}
		if (changed('family') || changed('style')) {
			info.fullName = options.fullName;
			info.postScriptName = options.postScriptName;
			delete info.uniqueID;
		}
		// FFJS merges omitted names from the source. Remove obsolete default
		// records when typographic names have become equal to legacy names.
		const names = font.tables.name?.names;
		if (!names) return;
		font.tables.name.names = names.filter((record) => {
			if (record.languageID !== 0 && record.languageID !== 0x409) return true;
			if (record.nameID === 16 && changed('family'))
				return info.typographicFamily !== info.familyName;
			if (record.nameID === 17 && (changed('style') || styleBitsChanged)) {
				return info.typographicSubfamily !== info.styleName;
			}
			return true;
		});
	}
}

export async function getSourceExport(project, format, options) {
	const source = project.sourceFont;
	const app = project.settings.app;
	if (
		!source ||
		source.format !== format ||
		!app.exportKerning ||
		!app.exportLigatures ||
		!app.exportUneditedItems ||
		!app.exportComponentsAsComposites
	)
		return;

	const current = { ...project.settings.font };
	const state = await exportState(project);
	if (source.baseline && state !== source.baseline.state) return;
	if (format === 'woff2') await initWoff2();
	let font;
	try {
		font = FontFlux.open(source.bytes);
	} catch (error) {
		console.warn('Could not open the attached font:', error);
		project.sourceFont = undefined;
		showToast('Original font unreadable. Rebuilding from the project.', 7000);
		return;
	}
	if (!source.baseline) {
		// Never treat the edited project as the baseline after reopening a .gs2.
		const original = new GlyphrStudioProject();
		await populateFontProject(font, original);
		source.baseline = await importBaseline(original);
	}
	const baseline = source.baseline;
	if (
		app.showNonCharPoints !== baseline.showNonCharPoints ||
		current.upm !== baseline.font.upm ||
		state !== baseline.state
	)
		return;
	const heightsChanged =
		current.capHeight !== baseline.font.capHeight || current.xHeight !== baseline.font.xHeight;
	if (heightsChanged && !(font.tables['OS/2']?.version >= 2)) return;

	patchMetadata(font, baseline.font, current, options);
	return font;
}
