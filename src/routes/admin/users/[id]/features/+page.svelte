<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { supabase } from '#lib/supabase.ts';
	import { authStore } from '#lib/stores/auth-store.svelte.ts';
	import { FEATURE_FLAGS, type FeatureFlags } from '#lib/feature-flags.ts';

	const userId = $derived(page.params.id);

	let nickname = $state('');
	let flags = $state<FeatureFlags>({});
	let loading = $state(true);
	let error = $state('');

	onMount(() => {
		if (!authStore.profile?.is_admin) {
			goto('/');
			return;
		}
		loadUser();
	});

	async function loadUser() {
		const { data, error: err } = await supabase.rpc('get_all_users');
		if (err) {
			error = err.message;
		} else {
			const user = (data ?? []).find((u: { id: string }) => u.id === userId);
			if (user) {
				nickname = user.nickname;
				flags = user.feature_flags ?? {};
			} else {
				error = 'User not found.';
			}
		}
		loading = false;
	}

	async function setFlag(flag: string, enabled: boolean) {
		error = '';
		const { error: err } = await supabase.rpc('set_feature_flag', {
			target_user_id: userId,
			flag,
			enabled
		});
		if (err) error = err.message;
		await loadUser();
	}
</script>

<div class="flex flex-col gap-6">
	<div class="flex items-center justify-between">
		<h1 class="text-2xl font-bold">Feature Flags{nickname ? `: ${nickname}` : ''}</h1>
		<a href="/admin" class="btn btn-ghost btn-sm">Back</a>
	</div>

	{#if error}
		<div class="alert alert-error text-sm">{error}</div>
	{/if}

	{#if loading}
		<div class="flex justify-center">
			<span class="loading loading-spinner loading-lg"></span>
		</div>
	{:else if nickname}
		<div class="flex flex-col gap-2">
			{#each FEATURE_FLAGS as flag (flag.key)}
				<label class="flex cursor-pointer items-center justify-between gap-4 rounded-lg bg-base-200 p-3">
					<span>
						<span class="block font-medium">{flag.label}</span>
						<span class="block text-sm text-base-content/70">{flag.description}</span>
					</span>
					<input
						type="checkbox"
						class="toggle"
						checked={flags[flag.key] === true}
						onchange={(e) => setFlag(flag.key, e.currentTarget.checked)}
					/>
				</label>
			{/each}
		</div>
	{/if}
</div>
