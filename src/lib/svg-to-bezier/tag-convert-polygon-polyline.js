import {
	chunkAndValidateParameters,
	// log,
	roundAndSanitize,
	sanitizeParameterData,
} from './svg-to-bezier.js';

/**
 * Converts an SVG Polygon or Polyline tag to Bezier Data Format
 * @param {object} tagData - Object with tag information
 * @returns {Array} - resulting path(s) in Bezier Data Format
 */
export function tagConvertPolygonPolyline(tagData) {
	// log(`\ntagConvertPolygonPolyline`);
	// log('tagData');
	// log(tagData);

	let bezierPath = [];
	let initialData = tagData?.attributes?.points || '';
	initialData = sanitizeParameterData(initialData);
	let data = chunkAndValidateParameters(initialData);

	// log('Polyline or Polygon data, cleaned & formatted:');
	// log(data);

	if (data.length < 4) return [];

	const first = { x: roundAndSanitize(data[0]), y: roundAndSanitize(data[1]) };
	let previous = first;
	for (let i = 2; i + 1 < data.length; i += 2) {
		const next = { x: roundAndSanitize(data[i]), y: roundAndSanitize(data[i + 1]) };
		bezierPath.push([previous, false, false, next]);
		previous = next;
	}

	if (tagData.name === 'polygon') {
		// Polygons are closed by default, Polylines are not
		bezierPath.push([previous, false, false, first]);
	}

	return [bezierPath];
}
