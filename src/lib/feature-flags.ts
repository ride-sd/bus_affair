/** Registry of per-user feature flags that admins can toggle at /admin/features. */
export interface FeatureFlag {
	key: string;
	label: string;
	description: string;
}

export const FEATURE_FLAGS: FeatureFlag[] = [
	{
		key: 'pink_mode',
		label: 'Pink mode',
		description: 'Pink theme, applied automatically. Follows the user’s light/dark setting.'
	}
];

export type FeatureFlags = Record<string, boolean>;
