<script lang="ts">
	import {
		AlertCircle,
		AlertTriangle,
		CheckCircle2,
		FileDown,
		FileSpreadsheet,
		LoaderCircle,
		Printer,
		RefreshCw,
		X
	} from '@lucide/svelte';
	import {
		buildTemplateDisplayRows,
		CERTIFIED_BY_LABEL,
		DRAFT_COPY_LABEL,
		formatTemplateHoursPerWeek,
		formatTemplatePrintedAt,
		formatTemplateSemester,
		NOTHING_FOLLOWS_LABEL,
		OFFICE_TITLE,
		paginateTemplateRows,
		REPORT_TITLE,
		ROWS_PER_PAGE,
		SCHOOL_ADDRESS,
		SCHOOL_NAME
	} from '#lib/grade-sheet-template';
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
		onDownloadPdf,
		onExportExcel,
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
		onDownloadPdf?: (payload: GradeSheetPayload) => void;
		onExportExcel?: (payload: GradeSheetPayload) => void;
		onRetry?: () => void;
		onClose: () => void;
	} = $props();

	const displayRows = $derived(payload ? buildTemplateDisplayRows(payload) : []);
	const pages = $derived(payload ? paginateTemplateRows(displayRows, ROWS_PER_PAGE) : []);
	const formattedSemester = $derived(payload ? formatTemplateSemester(payload.term) : '');
	const formattedPrintedAt = $derived(payload ? formatTemplatePrintedAt(payload.printedAt) : '');
	const formattedHours = $derived(payload ? formatTemplateHoursPerWeek(payload.activeClass) : '');
	const courseNo = $derived(
		payload ? payload.activeClass.displayCode?.trim() || payload.activeClass.code : ''
	);
	const schoolName = $derived(payload ? (payload.schoolName || SCHOOL_NAME).trim() : SCHOOL_NAME);
	const schoolAddress = $derived(
		payload ? (payload.schoolAddress || SCHOOL_ADDRESS).trim() : SCHOOL_ADDRESS
	);
	const instructorName = $derived(payload ? (payload.faculty.name || '').trim().toUpperCase() : '');
	const deanName = $derived(
		payload ? (payload.activeClass.deanName || '').trim().toUpperCase() : ''
	);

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
						Report of Grades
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

					{#if onDownloadPdf}
						<button
							type="button"
							disabled={loading || !payload || Boolean(errorMessage)}
							onclick={() => payload && onDownloadPdf(payload)}
							class="btn-press inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink-muted hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
						>
							<FileDown class="h-3.5 w-3.5 text-crimson" strokeWidth={2} />
							<span>Download PDF</span>
						</button>
					{/if}

					{#if onExportExcel}
						<button
							type="button"
							disabled={loading || !payload || Boolean(errorMessage)}
							onclick={() => payload && onExportExcel(payload)}
							class="btn-press inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink-muted hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
						>
							<FileSpreadsheet class="h-3.5 w-3.5 text-ink-secondary" strokeWidth={2} />
							<span>Export Excel</span>
						</button>
					{/if}

					<button
						type="button"
						disabled={loading || !payload || Boolean(errorMessage)}
						onclick={handlePrint}
						class="btn-press inline-flex items-center gap-1.5 rounded-lg bg-crimson px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
					>
						<Printer class="h-3.5 w-3.5" strokeWidth={2} />
						<span>Print</span>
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

			<!-- Scrollable Legal Paper Preview Viewport -->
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
					<div
						class="print-pages-stack mx-auto flex w-fit flex-col gap-6 transition-opacity duration-150 {loading
							? 'opacity-65'
							: 'opacity-100'}"
					>
						{#each pages as page (page.pageNumber)}
							<article
								aria-label="Printable SPC Registrar Report of Grades — Page {page.pageNumber}"
								class="print-grade-sheet spc-report-page bg-white text-black shadow-2xl ring-1 ring-ink/10"
							>
								<!-- Top Header: Seal + School Identity + Report of Grades -->
								<img
									src="/spc-seal.jpg"
									alt="St. Peter's College Seal"
									class="spc-seal"
								/>

								<div class="spc-school-name">{schoolName}</div>
								<div class="spc-school-address">{schoolAddress}</div>
								{#if payload.isDraft}
									<div class="spc-draft-copy" data-draft-label="true">{DRAFT_COPY_LABEL}</div>
								{/if}

								<div class="spc-report-title">{REPORT_TITLE}</div>
								<div class="spc-sem-label">Semester :</div>
								<div class="spc-sem-value">{formattedSemester}</div>
								<div class="spc-sy-label">School Year:</div>
								<div class="spc-sy-value">{payload.term.sy}</div>

								<!-- OFFICE OF THE REGISTRAR horizontal rule band -->
								<div class="spc-registrar-band">{OFFICE_TITLE}</div>

								<!-- Unbordered Course Metadata (2 lines) -->
								<div class="spc-meta-row1">
									<span class="spc-meta-course-label">COURSE NO.:</span>
									<span class="spc-meta-course-val">{courseNo}</span>
									<span class="spc-meta-title-label">DESCRIPTIVE TITLE:</span>
									<span class="spc-meta-title-val">{payload.activeClass.title}</span>
								</div>
								<div class="spc-meta-row2">
									<span class="spc-meta-section-label">SECTION:</span>
									<span class="spc-meta-section-val">{payload.activeClass.section}</span>
									<span class="spc-meta-units-label">CREDIT UNITS:</span>
									<span class="spc-meta-units-val">{payload.activeClass.units}</span>
									<span class="spc-meta-hours-label">HOURS/WEEK:</span>
									<span class="spc-meta-hours-val">{formattedHours}</span>
								</div>

								<!-- Bordered Report of Grades Table -->
								<div class="spc-table-wrap">
									<table class="spc-table">
										{#if payload.mode === 'raw'}
											<colgroup>
												<col style="width: 233.16pt;" />
												<col style="width: 37.8pt;" />
												<col style="width: 37.8pt;" />
												<col style="width: 37.8pt;" />
												<col style="width: 37.8pt;" />
												<col style="width: 156.36pt;" />
											</colgroup>
											<thead>
												<tr class="spc-thead-top">
													<th scope="col" rowspan="2" class="spc-th-name">Name of Student</th>
													<th scope="col" colspan="4" class="spc-th-group">INSTRUCTOR RAW GRADE</th>
													<th scope="col" rowspan="2" class="spc-th-remarks">Remarks</th>
												</tr>
												<tr class="spc-thead-sub">
													<th scope="col" class="spc-th-sub spc-th-sub-first">Prelim</th>
													<th scope="col" class="spc-th-sub">MTerm</th>
													<th scope="col" class="spc-th-sub">PreFin</th>
													<th scope="col" class="spc-th-sub spc-th-sub-last">Final</th>
												</tr>
											</thead>
										{:else}
											<colgroup>
												<col style="width: 233.16pt;" />
												<col style="width: 39.96pt;" />
												<col style="width: 39.96pt;" />
												<col style="width: 38.16pt;" />
												<col style="width: 33.12pt;" />
												<col style="width: 156.36pt;" />
											</colgroup>
											<thead>
												<tr class="spc-thead-top">
													<th scope="col" rowspan="2" class="spc-th-name">Name of Student</th>
													<th scope="col" colspan="3" class="spc-th-group">CUMULATIVE GRADE</th>
													<th scope="col" rowspan="2" class="spc-th-final">Final<br />Grade</th>
													<th scope="col" rowspan="2" class="spc-th-remarks">Remarks</th>
												</tr>
												<tr class="spc-thead-sub">
													<th scope="col" class="spc-th-sub spc-th-sub-first">Prelim</th>
													<th scope="col" class="spc-th-sub">MTerm</th>
													<th scope="col" class="spc-th-sub spc-th-sub-last">PreFin</th>
												</tr>
											</thead>
										{/if}
										<tbody>
											{#if page.rows.length === 0}
												<tr>
													<td colspan="6" class="spc-td-empty">
														{payload.scope === 'graduating'
															? 'No graduating students enrolled in this section.'
															: 'No enrolled students found in this section.'}
													</td>
												</tr>
											{:else}
												{#each page.rows as row, idx (row.studentId + '::' + row.rowNumber)}
													<tr class={idx === 0 ? 'spc-row-first' : 'spc-row'}>
														<td class="spc-td-student">
															<span class="spc-student-cell">
																<span class="spc-row-num">{row.rowNumber}</span>
																<span class="spc-student-line">{row.studentLine}</span>
															</span>
														</td>
														<td class={payload.mode === 'raw' ? 'spc-td-grade-center' : 'spc-td-prelim'}>
															{row.col1}
														</td>
														<td class="spc-td-grade-center">{row.col2}</td>
														<td class="spc-td-grade-center">{row.col3}</td>
														<td class="spc-td-grade-center">{row.col4}</td>
														<td class="spc-td-remark">{row.remark}</td>
													</tr>
												{/each}
											{/if}
										</tbody>
									</table>

									{#if page.isLastPage}
										<p class="spc-nothing-follows">{NOTHING_FOLLOWS_LABEL}</p>
									{/if}
								</div>

								<!-- Bottom-Pinned Official Signatory & Receipt Footer -->
								<footer class="spc-footer">
									<div class="spc-footer-rule"></div>
									<div class="spc-certified-by">{CERTIFIED_BY_LABEL}</div>

									<div class="spc-signatory spc-signatory-instructor">
										<div class="spc-signatory-name">{instructorName || '\u00A0'}</div>
										<div class="spc-signatory-role">INSTRUCTOR</div>
									</div>

									<div class="spc-signatory spc-signatory-dean">
										<div class="spc-signatory-name">{deanName || '\u00A0'}</div>
										<div class="spc-signatory-role">DEAN</div>
									</div>

									<div class="spc-printed-meta">
										<div>
											<span>Date/Time Printed </span><span class="spc-printed-gap">{formattedPrintedAt}</span>
										</div>
										<div>Page No. : {page.pageNumber}</div>
									</div>

									<div class="spc-received-label">Received by:</div>
									<div class="spc-received-staff">Registrar's Staff</div>
									<div class="spc-received-date">Date</div>
								</footer>
							</article>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	/* Exact Legal portrait (8.5in x 14in = 612pt x 1008pt) mirroring template-grades.pdf 1:1 */
	.spc-report-page {
		position: relative;
		width: 612pt;
		height: 1008pt;
		font-family: Arial, Helvetica, sans-serif;
		color: #000000;
		background: #ffffff;
		box-sizing: border-box;
		overflow: hidden;
		-webkit-font-smoothing: antialiased;
	}

	.spc-seal {
		position: absolute;
		left: 36.6pt;
		top: 42.24pt;
		width: 51pt;
		height: 50.28pt;
		object-fit: contain;
	}

	.spc-school-name {
		position: absolute;
		left: 114.12pt;
		top: 42.94pt;
		font-size: 10pt;
		font-weight: 700;
		font-style: italic;
		line-height: 1.12;
	}

	.spc-school-address {
		position: absolute;
		left: 114.12pt;
		top: 57.7pt;
		font-size: 10pt;
		font-weight: 400;
		line-height: 1.12;
	}

	.spc-draft-copy {
		position: absolute;
		left: 114.12pt;
		top: 85.4pt;
		font-size: 16pt;
		font-weight: 700;
		line-height: 1.08;
		letter-spacing: 0;
		color: #000000;
	}

	.spc-report-title {
		position: absolute;
		left: 438.48pt;
		top: 43.01pt;
		font-size: 12pt;
		font-weight: 700;
		font-style: italic;
		line-height: 1.12;
	}

	.spc-sem-label {
		position: absolute;
		left: 438pt;
		top: 60.58pt;
		font-size: 10pt;
		line-height: 1.12;
	}

	.spc-sem-value {
		position: absolute;
		left: 497.88pt;
		top: 60.82pt;
		font-size: 10pt;
		line-height: 1.12;
	}

	.spc-sy-label {
		position: absolute;
		left: 437.88pt;
		top: 74.02pt;
		font-size: 10pt;
		line-height: 1.12;
	}

	.spc-sy-value {
		position: absolute;
		left: 497.88pt;
		top: 74.02pt;
		font-size: 10pt;
		line-height: 1.12;
	}

	.spc-registrar-band {
		position: absolute;
		left: 36pt;
		top: 103.92pt;
		width: 540.72pt;
		height: 17.16pt;
		border-top: 0.5pt solid #000000;
		border-bottom: 0.5pt solid #000000;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 12pt;
		font-weight: 700;
		line-height: 1;
		box-sizing: border-box;
	}

	.spc-meta-row1,
	.spc-meta-row2 {
		position: absolute;
		left: 0;
		width: 612pt;
		height: 13pt;
		font-size: 10pt;
		font-weight: 400;
		line-height: 1.12;
	}

	.spc-meta-row1 {
		top: 125.26pt;
	}

	.spc-meta-row2 {
		top: 138.34pt;
	}

	.spc-meta-course-label {
		position: absolute;
		left: 36pt;
	}

	.spc-meta-course-val {
		position: absolute;
		left: 107.88pt;
		max-width: 72pt;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.spc-meta-title-label {
		position: absolute;
		left: 182.88pt;
	}

	.spc-meta-title-val {
		position: absolute;
		left: 285pt;
		max-width: 291.72pt;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.spc-meta-section-label {
		position: absolute;
		left: 36pt;
	}

	.spc-meta-section-val {
		position: absolute;
		left: 107.88pt;
		max-width: 115pt;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.spc-meta-units-label {
		position: absolute;
		left: 227.88pt;
	}

	.spc-meta-units-val {
		position: absolute;
		left: 306pt;
	}

	.spc-meta-hours-label {
		position: absolute;
		left: 377.88pt;
	}

	.spc-meta-hours-val {
		position: absolute;
		left: 456pt;
	}

	.spc-table-wrap {
		position: absolute;
		left: 36pt;
		top: 153pt;
		width: 540.72pt;
	}

	.spc-table {
		width: 540.72pt;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: 9pt;
		line-height: 1.12;
		color: #000000;
	}

	.spc-thead-top {
		height: 15.6pt;
	}

	.spc-thead-sub {
		height: 14.4pt;
	}

	.spc-th-name,
	.spc-th-group,
	.spc-th-final,
	.spc-th-remarks {
		border: 0.5pt solid #000000;
		font-weight: 700;
		background: #ffffff;
		padding: 0;
		vertical-align: middle;
	}

	.spc-th-name {
		text-align: left;
		padding-left: 26.28pt;
	}

	.spc-th-group {
		text-align: center;
	}

	.spc-th-final {
		text-align: center;
		line-height: 1.35;
	}

	.spc-th-remarks {
		text-align: left;
		padding-left: 5.64pt;
	}

	/* Match template-grades.pdf: no vertical dividers between Prelim/MTerm/PreFin in the header */
	.spc-th-sub {
		border-top: 0.5pt solid #000000;
		border-bottom: 0.5pt solid #000000;
		border-left: none;
		border-right: none;
		font-weight: 700;
		text-align: center;
		background: #ffffff;
		padding: 0;
		vertical-align: middle;
	}

	.spc-th-sub-first {
		border-left: 0.5pt solid #000000;
	}

	.spc-th-sub-last {
		border-right: 0.5pt solid #000000;
	}

	.spc-row-first {
		height: 16.2pt;
	}

	.spc-row {
		height: 15.6pt;
	}

	.spc-td-student,
	.spc-td-prelim,
	.spc-td-grade-center,
	.spc-td-remark,
	.spc-td-empty {
		border: 0.5pt solid #000000;
		padding: 0;
		vertical-align: middle;
		font-weight: 400;
	}

	.spc-student-cell {
		display: flex;
		align-items: center;
		padding-left: 5.04pt;
		padding-right: 3pt;
		overflow: hidden;
		white-space: nowrap;
	}

	.spc-row-num {
		flex: 0 0 16.2pt;
		text-align: left;
	}

	.spc-student-line {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.spc-td-prelim {
		text-align: left;
		padding-left: 3.12pt;
	}

	.spc-td-grade-center {
		text-align: center;
	}

	.spc-td-remark {
		text-align: left;
		padding-left: 5.64pt;
		padding-right: 3pt;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.spc-td-empty {
		height: 22pt;
		text-align: center;
		font-style: italic;
	}

	.spc-nothing-follows {
		margin: 3.6pt 0 0 0;
		padding: 0;
		font-size: 9pt;
		font-weight: 400;
		line-height: 1.12;
		text-align: left;
	}

	.spc-footer {
		position: absolute;
		left: 0;
		top: 786.24pt;
		width: 612pt;
		height: 120pt;
		font-size: 10pt;
		font-weight: 400;
		line-height: 1.12;
	}

	.spc-footer-rule {
		position: absolute;
		left: 36pt;
		top: 0;
		width: 540.72pt;
		border-top: 0.5pt solid #000000;
	}

	.spc-certified-by {
		position: absolute;
		left: 37.92pt;
		top: 5.5pt;
	}

	.spc-signatory {
		position: absolute;
		top: 37.3pt;
		text-align: center;
	}

	.spc-signatory-instructor {
		left: 87.84pt;
		width: 169.44pt;
	}

	.spc-signatory-dean {
		left: 317.88pt;
		width: 169.32pt;
	}

	.spc-signatory-name {
		min-height: 12pt;
		padding-bottom: 1.6pt;
		border-bottom: 0.5pt solid #000000;
		white-space: nowrap;
	}

	.spc-signatory-role {
		margin-top: 2.5pt;
	}

	.spc-printed-meta {
		position: absolute;
		left: 34.8pt;
		top: 79.9pt;
		font-style: italic;
		line-height: 1.18;
	}

	.spc-printed-gap {
		margin-left: 2.2pt;
	}

	.spc-received-label {
		position: absolute;
		left: 240.12pt;
		top: 79.2pt;
	}

	.spc-received-staff {
		position: absolute;
		left: 297.24pt;
		top: 94.32pt;
		width: 102.48pt;
		border-top: 0.5pt solid #000000;
		padding-top: 2.3pt;
		text-align: center;
	}

	.spc-received-date {
		position: absolute;
		left: 416.04pt;
		top: 94.32pt;
		width: 55.56pt;
		border-top: 0.5pt solid #000000;
		padding-top: 2.3pt;
		text-align: center;
	}
</style>
