type Theme = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'bus-affair-theme';
// Cached so a theme variant is applied before first paint (see app.html).
const VARIANT_STORAGE_KEY = 'bus-affair-theme-variant';

let theme = $state<Theme>('system');
let variant: string | null = null;
let mediaQuery: MediaQueryList | null = null;

function applyTheme() {
	const base =
		theme === 'system'
			? window.matchMedia('(prefers-color-scheme: dark)').matches
				? 'dark'
				: 'light'
			: theme;
	// A variant (e.g. "pink") restyles the user's light/dark choice: "pink" / "pink-dark".
	document.documentElement.dataset.theme = variant
		? base === 'dark'
			? `${variant}-dark`
			: variant
		: base;
}

export const themeStore = {
	get theme() {
		return theme;
	},

	init() {
		const stored = localStorage.getItem(STORAGE_KEY) as Theme | null;
		theme = stored ?? 'system';
		variant = localStorage.getItem(VARIANT_STORAGE_KEY);

		mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
		mediaQuery.addEventListener('change', applyTheme);

		applyTheme();
	},

	set(newTheme: Theme) {
		theme = newTheme;
		localStorage.setItem(STORAGE_KEY, newTheme);
		applyTheme();
	},

	/** Applies a themed variant of light/dark (e.g. via a feature flag). Pass null to clear. */
	setVariant(name: string | null) {
		variant = name;
		if (name) localStorage.setItem(VARIANT_STORAGE_KEY, name);
		else localStorage.removeItem(VARIANT_STORAGE_KEY);
		applyTheme();
	}
};
