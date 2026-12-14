<script lang="ts">
	import { BookOpen, Clock, Lock, MapPin, Users } from '@lucide/svelte';
	import type { AssignedClass } from '#lib/types';

	let {
		classes,
		activeKey,
		loading = false,
		onSelect
	}: {
		classes: AssignedClass[];
		activeKey: string;
		loading?: boolean;
		onSelect: (cls: AssignedClass) => void;
	} = $props();

	function keyFor(cls: AssignedClass): string {
		return `${cls.code}::${cls.section}`;
	}
</script>

<section aria-label="Assigned sections" class="border-b border-hairline bg-surface/80">
	<div class="mx-auto max-w-[1440px] px-4 py-3.5 sm:px-6">
		{#if classes.length === 0}
			<div
				class="flex items-center gap-3 rounded-xl border border-hairline bg-subtle/60 px-4 py-4 text-sm text-ink-secondary"
			>
				<BookOpen class="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.9} />
				<p>No sections are assigned to your faculty account for the active semester.</p>
			</div>
		{:else}
			<div class="ledger-scroll flex gap-3 overflow-x-auto pb-1">
				{#each classes as cls (keyFor(cls))}
					{@const isActive = keyFor(cls) === activeKey}
					<button
						type="button"
						onclick={() => onSelect(cls)}
						disabled={loading && !isActive}
						aria-pressed={isActive}
						class="btn-press group flex min-w-[248px] shrink-0 flex-col justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors sm:min-w-[268px] {isActive
							? 'border-crimson bg-crimson-tint'
							: 'border-hairline bg-surface hover:border-border-strong hover:bg-subtle/50'}"
					>
						<div class="flex w-full items-center justify-between gap-2">
							<span
								class="font-mono text-xs font-semibold tracking-tight tabular-nums {isActive
									? 'text-crimson'
									: 'text-ink'}"
							>
								{cls.code} · {cls.section}
							</span>
							<div class="flex shrink-0 items-center gap-1.5">
								{#if cls.locked}
									<span
										class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold {isActive
											? 'border-crimson-border bg-surface text-crimson'
											: 'border-crimson-border bg-crimson-tint text-crimson'}"
										title="All grades locked — Registrar/Admin required to unlock"
									>
										<Lock class="h-2.5 w-2.5" strokeWidth={2.2} />
										<span>Locked</span>
									</span>
								{:else if cls.lockGraduating}
									<span
										class="inline-flex items-center gap-1 rounded-full border border-dirty-border/60 bg-dirty-bg px-2 py-0.5 text-[10px] font-semibold text-dirty-fg"
										title="Graduating student grades are locked"
									>
										<Lock class="h-2.5 w-2.5" strokeWidth={2.2} />
										<span>Grad. Locked</span>
									</span>
								{/if}
								<span
									class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums {isActive
										? 'border-crimson-border bg-surface text-crimson'
										: 'border-hairline bg-subtle text-ink-secondary'}"
									title="Graded students out of enrolled"
								>
									<Users class="h-3 w-3" strokeWidth={2} />
									{cls.gradedComplete}/{cls.enrolled}
								</span>
							</div>
						</div>

						<p
							class="mt-1 line-clamp-1 text-sm font-semibold {isActive
								? 'text-crimson-hover'
								: 'text-ink'}"
							title={cls.title}
						>
							{cls.title}
						</p>

						<div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
							{#if cls.schedule}
								<span class="inline-flex items-center gap-1">
									<Clock class="h-3 w-3 shrink-0" strokeWidth={1.85} />
									<span>{cls.schedule}</span>
								</span>
							{/if}
							{#if cls.room}
								<span class="inline-flex items-center gap-1 font-mono tabular-nums">
									<MapPin class="h-3 w-3 shrink-0" strokeWidth={1.85} />
									<span>{cls.room}</span>
								</span>
							{/if}
						</div>
					</button>
				{/each}
			</div>
		{/if}
	</div>
</section>
