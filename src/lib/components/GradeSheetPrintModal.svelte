<script lang="ts">
	import {
		AlertCircle,
		AlertTriangle,
		CheckCircle2,
		LoaderCircle,
		Printer,
		RefreshCw,
		X
	} from '@lucide/svelte';
	import type { GradeSheetMode, GradeSheetPayload, GradeSheetScope } from '#lib/types';

	let {
		open,
		mode,
		scope,
		payload,
		loading = false,
		errorMessage = null,
		hasUnsavedChanges = false,
		onChangeMode,
		onChangeScope,
		onRetry,
		onClose
	}: {
		open: boolean;
		mode: GradeSheetMode;
		scope: GradeSheetScope;
		payload: GradeSheetPayload | null;
		loading?: boolean;
		errorMessage?: string | null;
		hasUnsavedChanges?: boolean;
		onChangeMode: (mode: GradeSheetMode) => void;
		onChangeScope: (scope: GradeSheetScope) => void;
		onRetry?: () => void;
		onClose: () => void;
	} = $props();

	$effect(() => {
		if (typeof document === 'undefined') return;
		document.body.classList.toggle('printing-grade-sheet', open);
		return () => {
			document.body.classList.remove('printing-grade-sheet');
		};
	});

	function handleKeydown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onClose();
		}
	}

	function formatPrintedAt(iso: string): string {
		const parsed = new Date(iso);
		if (Number.isNaN(parsed.getTime())) return iso;
		return parsed.toLocaleString('en-PH', {
			year: 'numeric',
			month: 'short',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			hour12: true
		});
	}

	function handlePrint() {
		if (typeof window !== 'undefined') {
			window.print();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="print-modal-root modal-backdrop-enter fixed inset-0 z-50 flex flex-col bg-ink/55 backdrop-blur-[2px]"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
	>
		<!-- Screen-only Action Toolbar -->
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="gradesheet-modal-title"
			class="flex min-h-0 flex-1 flex-col"
		>
			<div
				class="no-print flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface px-4 py-3 shadow-sm sm:px-6"
			>
				<div class="flex min-w-0 flex-wrap items-center gap-2.5">
					<h2
						id="gradesheet-modal-title"
						class="text-sm font-bold tracking-[-0.01em] text-ink sm:text-base"
					>
						Official Grade Sheet
					</h2>

					{#if payload && !loading}
						{#if payload.isDraft}
							<span
								class="inline-flex items-center gap-1 rounded-full border border-dirty-border/70 bg-dirty-bg px-2.5 py-0.5 text-[11px] font-semibold text-dirty-fg"
							>
								<AlertTriangle class="h-3 w-3" strokeWidth={2.2} />
								<span>DRAFT COPY</span>
							</span>
						{:else}
							<span
								class="inline-flex items-center gap-1 rounded-full border border-saved-border bg-saved-bg px-2.5 py-0.5 text-[11px] font-semibold text-saved-fg"
							>
								<CheckCircle2 class="h-3 w-3" strokeWidth={2.2} />
								<span>OFFICIAL / LOCKED</span>
							</span>
						{/if}
					{/if}

					{#if hasUnsavedChanges}
						<span
							class="inline-flex items-center gap-1 rounded-full border border-dirty-border/60 bg-dirty-bg/75 px-2.5 py-0.5 text-[11px] font-medium text-dirty-fg"
						>
							<AlertCircle class="h-3 w-3 shrink-0" strokeWidth={2} />
							<span>Unsaved edits not included — save first</span>
						</span>
					{/if}
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<div
						role="group"
						aria-label="Grade sheet mode"
						class="inline-flex rounded-lg border border-border-strong bg-subtle p-0.5 text-xs"
					>
						<button
							type="button"
							aria-pressed={mode === 'raw'}
							disabled={loading}
							onclick={() => {
								if (mode !== 'raw') onChangeMode('raw');
							}}
							class="rounded-md px-2.5 py-1 font-semibold transition-colors {mode === 'raw'
								? 'bg-surface text-ink shadow-xs'
								: 'text-ink-secondary hover:text-ink'}"
						>
							Raw Score
						</button>
						<button
							type="button"
							aria-pressed={mode === 'cumulative'}
							disabled={loading}
							onclick={() => {
								if (mode !== 'cumulative') onChangeMode('cumulative');
							}}
							class="rounded-md px-2.5 py-1 font-semibold transition-colors {mode === 'cumulative'
								? 'bg-surface text-ink shadow-xs'
								: 'text-ink-secondary hover:text-ink'}"
						>
							Cumulative
						</button>
					</div>

					<div
						role="group"
						aria-label="Student scope"
						class="inline-flex rounded-lg border border-border-strong bg-subtle p-0.5 text-xs"
					>
						<button
							type="button"
							aria-pressed={scope === 'all'}
							disabled={loading}
							onclick={() => {
								if (scope !== 'all') onChangeScope('all');
							}}
							class="rounded-md px-2.5 py-1 font-semibold transition-colors {scope === 'all'
								? 'bg-surface text-ink shadow-xs'
								: 'text-ink-secondary hover:text-ink'}"
						>
							All Students
						</button>
						<button
							type="button"
							aria-pressed={scope === 'graduating'}
							disabled={loading}
							onclick={() => {
								if (scope !== 'graduating') onChangeScope('graduating');
							}}
							class="rounded-md px-2.5 py-1 font-semibold transition-colors {scope === 'graduating'
								? 'bg-surface text-ink shadow-xs'
								: 'text-ink-secondary hover:text-ink'}"
						>
							Graduating Only
						</button>
					</div>

					<button
						type="button"
						disabled={loading || !payload || Boolean(errorMessage)}
						onclick={handlePrint}
						class="btn-press inline-flex items-center gap-1.5 rounded-lg bg-crimson px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
					>
						<Printer class="h-3.5 w-3.5" strokeWidth={2} />
						<span>Print / Save as PDF</span>
					</button>

					<button
						type="button"
						onclick={onClose}
						aria-label="Close grade sheet preview"
						class="btn-press rounded-lg border border-border-strong bg-surface p-1.5 text-ink-secondary hover:bg-subtle hover:text-ink"
					>
						<X class="h-4 w-4" strokeWidth={2} />
					</button>
				</div>
			</div>

			<!-- Scrollable Paper Preview Viewport -->
			<div
				class="print-preview-viewport ledger-scroll flex-1 overflow-auto px-3 py-5 sm:px-6"
				role="presentation"
				onclick={(e) => {
					if (e.target === e.currentTarget) onClose();
				}}
			>
				{#if errorMessage}
					<div
						role="alert"
						class="no-print mx-auto mt-10 max-w-md rounded-xl border border-error-border bg-surface p-6 text-center shadow-lg"
					>
						<AlertCircle class="mx-auto h-8 w-8 text-error-fg" strokeWidth={1.9} />
						<h3 class="mt-3 text-sm font-bold text-ink">Unable to load grade sheet</h3>
						<p class="mt-1 text-xs leading-relaxed text-ink-secondary">{errorMessage}</p>
						<div class="mt-4 flex items-center justify-center gap-2">
							{#if onRetry}
								<button
									type="button"
									onclick={onRetry}
									class="btn-press inline-flex items-center gap-1.5 rounded-lg bg-crimson px-3.5 py-2 text-xs font-semibold text-white hover:bg-crimson-hover"
								>
									<RefreshCw class="h-3.5 w-3.5" strokeWidth={2} />
									<span>Try Again</span>
								</button>
							{/if}
							<button
								type="button"
								onclick={onClose}
								class="btn-press rounded-lg border border-border-strong bg-surface px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
							>
								Close
							</button>
						</div>
					</div>
				{:else if loading && !payload}
					<div
						class="no-print mx-auto mt-14 flex max-w-sm flex-col items-center justify-center rounded-xl border border-hairline bg-surface px-6 py-10 text-center shadow-lg"
					>
						<LoaderCircle class="h-6 w-6 animate-spin text-crimson" strokeWidth={2} />
						<p class="mt-3 text-sm font-medium text-ink">Preparing official grade sheet...</p>
						<p class="mt-1 text-xs text-ink-muted">
							Fetching saved {mode === 'cumulative' ? 'cumulative' : 'raw score'} records
						</p>
					</div>
				{:else if payload}
					<article
						aria-label="Printable SPC Registrar Grade Sheet"
						class="print-grade-sheet relative mx-auto w-[8.5in] min-h-[14in] bg-white px-[0.45in] py-[0.4in] text-black shadow-2xl ring-1 ring-ink/10 transition-opacity duration-150 {loading
							? 'opacity-65'
							: 'opacity-100'}"
					>
						{#if payload.isDraft}
							<div
								aria-hidden="true"
								data-draft-watermark="true"
								class="print-draft-watermark pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden select-none"
							>
								<span
									class="-rotate-35 border-[6px] border-crimson/20 px-9 py-3 text-center font-sans text-6xl font-black tracking-[0.18em] text-crimson/16 uppercase"
								>
									DRAFT COPY
								</span>
							</div>
						{/if}

						<div class="relative z-20">
							<!-- Official SPC Registrar Letterhead -->
							<header class="grid grid-cols-[84px_1fr_84px] items-center gap-3 pb-3">
								<div class="flex items-center justify-start">
									<img
										src="/spc-seal.jpg"
										alt="St. Peter's College Seal"
										class="h-[74px] w-[74px] object-contain"
									/>
								</div>

								<div class="text-center">
									<h1 class="spc-serif text-[20px] leading-tight font-bold text-black">
										{payload.schoolName}
									</h1>
									<p class="mt-0.5 text-[11px] text-neutral-700">
										{payload.schoolAddress}
									</p>
									<p
										class="mt-1 text-[11px] font-bold tracking-[0.14em] text-black uppercase"
									>
										OFFICE OF THE REGISTRAR
									</p>
									<p class="spc-serif mt-1.5 text-[16px] font-bold text-black">
										{payload.scope === 'graduating'
											? 'Report of Grades for Graduating Students'
											: 'Grade Sheet'}
									</p>
									<p class="mt-0.5 text-[11px] font-medium text-neutral-800">
										<span>Semester: {payload.term.semester}</span>
										<span class="mx-2">•</span>
										<span>School Year: {payload.term.sy}</span>
									</p>
									<p
										class="mt-0.5 text-[10px] font-semibold tracking-[0.1em] text-neutral-600 uppercase"
									>
										{payload.mode === 'cumulative'
											? 'Cumulative Grade Sheet'
											: 'Raw Score Sheet'}
									</p>
								</div>

								<div aria-hidden="true"></div>
							</header>

							<!-- Course Metadata Grid -->
							<div class="mb-3 border border-black text-[11px]">
								<div class="grid grid-cols-12 border-b border-black">
									<div class="col-span-4 border-r border-black px-2.5 py-1.5">
										<span class="font-bold uppercase">COURSE NO.:</span>
										<span class="ml-1.5 font-mono font-semibold tabular-nums">
											{payload.activeClass.displayCode || payload.activeClass.code}
										</span>
									</div>
									<div class="col-span-2 border-r border-black px-2.5 py-1.5">
										<span class="font-bold uppercase">SECTION:</span>
										<span class="ml-1 font-mono font-semibold tabular-nums">
											{payload.activeClass.section}
										</span>
									</div>
									<div class="col-span-3 border-r border-black px-2.5 py-1.5">
										<span class="font-bold uppercase">CREDIT UNITS:</span>
										<span class="ml-1 font-mono font-semibold tabular-nums">
											{payload.activeClass.units}
										</span>
									</div>
									<div class="col-span-3 px-2.5 py-1.5">
										<span class="font-bold uppercase">HOURS/WEEK:</span>
										<span class="ml-1 font-mono font-semibold tabular-nums">
											{payload.activeClass.hoursPerWeek ?? payload.activeClass.units}
										</span>
									</div>
								</div>
								<div class="px-2.5 py-1.5">
									<span class="font-bold uppercase">DESCRIPTIVE TITLE:</span>
									<span class="ml-1.5 font-semibold">{payload.activeClass.title}</span>
								</div>
							</div>

							<!-- Bordered Grade Sheet Table -->
							<table class="w-full border-collapse border border-black text-[11px] text-black">
								{#if payload.mode === 'raw'}
									<thead>
										<tr class="bg-neutral-100">
											<th
												scope="col"
												rowspan="2"
												class="w-9 border border-black px-1.5 py-1.5 text-center font-bold"
											>
												#
											</th>
											<th
												scope="col"
												rowspan="2"
												class="border border-black px-2.5 py-1.5 text-left font-bold"
											>
												ID No. &amp; Name of Student
											</th>
											<th
												scope="col"
												colspan="4"
												class="border border-black px-2 py-1 text-center font-bold"
											>
												Instructor Raw Grade
											</th>
											<th
												scope="col"
												rowspan="2"
												class="w-[150px] border border-black px-2 py-1.5 text-left font-bold"
											>
												Remarks
											</th>
										</tr>
										<tr class="bg-neutral-100 text-[10px]">
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												Prelim
											</th>
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												MTerm
											</th>
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												PreFin
											</th>
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												Final
											</th>
										</tr>
									</thead>
									<tbody>
										{#if payload.rows.length === 0}
											<tr>
												<td
													colspan="7"
													class="border border-black px-4 py-6 text-center text-neutral-600 italic"
												>
													{payload.scope === 'graduating'
														? 'No graduating students enrolled in this section.'
														: 'No enrolled students found in this section.'}
												</td>
											</tr>
										{:else}
											{#each payload.rows as row, idx (row.id)}
												<tr>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{idx + 1}
													</td>
													<td class="border border-black px-2.5 py-1">
														<span class="font-mono tabular-nums">{row.id}</span>
														<span class="ml-2.5 uppercase">{row.name}</span>
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.prelim}
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.midterm}
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.prefinal}
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.final}
													</td>
													<td class="border border-black px-2 py-1 break-words">
														{row.remark}
													</td>
												</tr>
											{/each}
										{/if}
										<tr>
											<td
												colspan="7"
												class="border border-black px-2 py-2 text-center font-mono text-[10px] font-semibold tracking-[0.18em] text-neutral-700"
											>
												***** NOTHING FOLLOWS *****
											</td>
										</tr>
									</tbody>
								{:else}
									<thead>
										<tr class="bg-neutral-100">
											<th
												scope="col"
												rowspan="2"
												class="w-9 border border-black px-1.5 py-1.5 text-center font-bold"
											>
												#
											</th>
											<th
												scope="col"
												rowspan="2"
												class="border border-black px-2.5 py-1.5 text-left font-bold"
											>
												ID No. &amp; Name of Student
											</th>
											<th
												scope="col"
												colspan="3"
												class="border border-black px-2 py-1 text-center font-bold uppercase"
											>
												CUMULATIVE GRADE
											</th>
											<th
												scope="col"
												rowspan="2"
												class="w-[68px] border border-black px-1.5 py-1.5 text-center font-bold"
											>
												Final Grade
											</th>
											<th
												scope="col"
												rowspan="2"
												class="w-[150px] border border-black px-2 py-1.5 text-left font-bold"
											>
												Remarks
											</th>
										</tr>
										<tr class="bg-neutral-100 text-[10px]">
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												Prelim
											</th>
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												MTerm
											</th>
											<th
												scope="col"
												class="w-15 border border-black px-1.5 py-1 text-center font-bold"
											>
												PreFin
											</th>
										</tr>
									</thead>
									<tbody>
										{#if payload.rows.length === 0}
											<tr>
												<td
													colspan="7"
													class="border border-black px-4 py-6 text-center text-neutral-600 italic"
												>
													{payload.scope === 'graduating'
														? 'No graduating students enrolled in this section.'
														: 'No enrolled students found in this section.'}
												</td>
											</tr>
										{:else}
											{#each payload.rows as row, idx (row.id)}
												<tr>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{idx + 1}
													</td>
													<td class="border border-black px-2.5 py-1">
														<span class="font-mono tabular-nums">{row.id}</span>
														<span class="ml-2.5 uppercase">{row.name}</span>
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.prelim}
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.midterm}
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono tabular-nums"
													>
														{row.prefinal}
													</td>
													<td
														class="border border-black px-1.5 py-1 text-center font-mono font-bold tabular-nums"
													>
														{row.finalGrade}
													</td>
													<td class="border border-black px-2 py-1 break-words">
														{row.remark}
													</td>
												</tr>
											{/each}
										{/if}
										<tr>
											<td
												colspan="7"
												class="border border-black px-2 py-2 text-center font-mono text-[10px] font-semibold tracking-[0.18em] text-neutral-700"
											>
												***** NOTHING FOLLOWS *****
											</td>
										</tr>
									</tbody>
								{/if}
							</table>

							<!-- Official Signatory Footer -->
							<footer class="print-signatories mt-7 text-[11px] text-black">
								<p class="font-bold tracking-wide uppercase">ABOVE GRADES CERTIFIED BY:</p>

								<div class="mt-9 grid grid-cols-2 gap-12">
									<div>
										<div
											class="min-h-[1.25rem] border-b border-black pb-1 text-center text-xs font-bold uppercase"
										>
											{payload.faculty.name.toUpperCase()}
										</div>
										<p
											class="mt-1 text-center text-[10px] font-semibold tracking-wider text-neutral-700 uppercase"
										>
											INSTRUCTOR
										</p>
									</div>

									<div>
										<div
											class="min-h-[1.25rem] border-b border-black pb-1 text-center text-xs font-bold uppercase"
										>
											{payload.activeClass.deanName
												? payload.activeClass.deanName.toUpperCase()
												: '\u00A0'}
										</div>
										<p
											class="mt-1 text-center text-[10px] font-semibold tracking-wider text-neutral-700 uppercase"
										>
											DEAN
										</p>
									</div>
								</div>

								<div
									class="mt-8 flex items-start justify-between gap-8 border-t border-neutral-300 pt-4"
								>
									<div>
										<div class="flex items-end gap-2">
											<span class="font-medium">Received by:</span>
											<span class="inline-block w-52 border-b border-black">&nbsp;</span>
										</div>
										<p class="mt-1 pl-[84px] text-[10px] text-neutral-600">
											Registrar's Staff
										</p>
									</div>

									<div class="flex items-end gap-2">
										<span class="font-medium">Date:</span>
										<span class="inline-block w-36 border-b border-black">&nbsp;</span>
									</div>
								</div>

								<div
									class="mt-4 flex items-center justify-between text-[10px] text-neutral-600 tabular-nums"
								>
									<span>Date/Time Printed: {formatPrintedAt(payload.printedAt)}</span>
									<span>
										{payload.isDraft
											? 'DRAFT COPY — UNLOCKED SECTION'
											: 'OFFICIAL REGISTRAR COPY'}
									</span>
								</div>
							</footer>
						</div>
					</article>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.spc-serif {
		font-family: Georgia, 'Times New Roman', Times, serif;
	}
</style>
