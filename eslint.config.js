import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
	{
		ignores: [
			'**/*.test.js',
			'src/lib/font-flux-js/**',
			'src/lib/svg-to-bezier/**',
			'src/lib/xml-to-json.js',
			'src/lib/unicode/unicode_definitions/generate.cjs',
			'dev/lib/**',
			'dev/samples/**',
			'dev/io/**',
			'REFACTOR_*',
			'opentype*',
		],
	},
	js.configs.recommended,
	...tseslint.configs.recommended,
	{
		languageOptions: {
			ecmaVersion: 'latest',
			sourceType: 'module',
			globals: {
				...globals.browser,
				log: 'readonly',
			},
		},
		rules: {
			'@typescript-eslint/no-unused-vars': [
				'warn',
				{
					varsIgnorePattern:
						'^(GlyphElement|XYPoint|Coord|Maxes|ControlPoint|PathPoint|Segment|Path|PolySegment|Segment|ComponentInstance|Glyph|KernGroup|CharacterRange|GlyphrStudioProject|ProjectEditor|EditCanvas)$',
				},
			],
		},
	}
);
