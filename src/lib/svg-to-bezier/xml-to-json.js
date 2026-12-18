/*!
 * XMLtoJSON v2.1.0
 * Author: Matthew LaGrandeur
 * https://github.com/mattlag/XMLtoJSON
 * License: GNU General Public License v3.0 (GPL-3.0)
 */

/**
 * @typedef {Object} XMLTag
 * @property {string} name Qualified node name.
 * @property {Record<string, string>} attributes
 * @property {string | Array<string | XMLTag>} content
 */

/**
 * Convert the document element of an XML string to a JavaScript object.
 * @param {string} [inputXML='']
 * @param {Object} [trimOptions]
 * @param {boolean} [trimOptions.trimWhitespace=true] Strip all outer whitespace first.
 * @param {boolean} [trimOptions.trimNewlines=true] Remove carriage returns and line feeds.
 * @param {boolean} [trimOptions.trimTabs=true] Remove tabs.
 * @returns {XMLTag}
 * @throws {SyntaxError} If XML parsing fails or DOMParser is unavailable.
 */
export function XMLtoJSON(inputXML = '', trimOptions = {}) {
	if (typeof DOMParser === 'undefined') {
		throw new SyntaxError('No XML document parser found.');
	}

	const xmlDoc = new DOMParser().parseFromString(inputXML, 'text/xml');
	const root = xmlDoc.documentElement;
	if (!root) throw new SyntaxError('XML document has no root element.');
	checkParseError(root);

	const { trimWhitespace = true, trimNewlines = true, trimTabs = true } = trimOptions;
	let remove;
	if (trimNewlines && trimTabs) remove = /[\r\n\t]/g;
	else if (trimNewlines) remove = /[\r\n]/g;
	else if (trimTabs) remove = /\t/g;

	return convert(root);

	function trim(text) {
		if (trimWhitespace) text = text.trim();
		return remove ? text.replace(remove, '') : text;
	}

	function convert(node) {
		const attributes = {};
		if (node.attributes) {
			for (const attribute of node.attributes) {
				attributes[attribute.name] = trim(attribute.value);
			}
		}

		if (!node.firstChild) {
			const content = node.nodeValue === null ? '' : trim(node.nodeValue);
			return { name: node.nodeName, attributes, content };
		}

		const content = [];
		for (let child = node.firstChild; child; child = child.nextSibling) {
			if (child.nodeType === 3) { // Text
				const value = trim(child.nodeValue);
				if (value !== '') content.push(value);
			} else if (child.nodeType === 8) { // Comment
				content.push(`<!-- ${trim(child.nodeValue)} -->`);
			} else {
				content.push(convert(child));
			}
		}
		return { name: node.nodeName, attributes, content };
	}
}

function checkParseError(root) {
	// Firefox replaces the document with a parsererror and its source excerpt.
	if (
		root.localName === 'parsererror' &&
		root.namespaceURI === 'http://www.mozilla.org/newlayout/xml/parsererror.xml' &&
		root.firstElementChild?.localName === 'sourcetext'
	) {
		throw new SyntaxError(root.textContent.trim() || 'Invalid XML.');
	}

	// Chromium and WebKit prepend a diagnostic to the root or an XHTML wrapper.
	const xhtml = 'http://www.w3.org/1999/xhtml';
	let error = root.firstElementChild;
	if (root.namespaceURI === xhtml && root.localName === 'html') {
		if (error?.localName === 'head') error = error.nextElementSibling;
		if (error?.localName === 'body') error = error.firstElementChild;
	}
	if (error?.localName === 'parsererror' && error.namespaceURI === xhtml) {
		const heading = error.firstElementChild;
		const details = heading?.nextElementSibling;
		if (heading?.localName === 'h3' && details?.localName === 'div') {
			throw new SyntaxError(details.textContent.trim() || 'Invalid XML.');
		}
	}
}
