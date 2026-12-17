<script lang="ts">
	import { AlertCircle, CheckCircle2, RotateCcw, Save } from '@lucide/svelte';
	import GradeLedger from '#lib/components/GradeLedger.svelte';
	import GradeSheetPrintModal from '#lib/components/GradeSheetPrintModal.svelte';
	import LockConfirmModal from '#lib/components/LockConfirmModal.svelte';
	import SaveConfirmModal from '#lib/components/SaveConfirmModal.svelte';
	import SubjectRail from '#lib/components/SubjectRail.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import UnsavedSwitchModal from '#lib/components/UnsavedSwitchModal.svelte';
	import { buildExcelFilename, buildGradeSheetXlsx } from '#lib/excel-export';
	import { buildGradeSheetPdf, buildPdfFilename } from '#lib/pdf-export';
	import { computeDirtyRows, GRADE_PERIODS, validateGradeValue } from '#lib/grades';
	import type { GradeCellPatch } from '#lib/grade-paste';
	import type {
		AssignedClass,
		BatchSaveResponse,
		GradePeriodKey,
		GradeSheetMode,
		GradeSheetPayload,
		GradeSheetScope,
		LockScope,
		LockSectionResponse,
		RosterStudent
	} from '#lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	function classKey(cls: Pick<AssignedClass, 'code' | 'section'>): string {
		return `${cls.code}::${cls.section}`;
	}

	function cloneRoster(list: RosterStudent[]): RosterStudent[] {
		return list.map((student) => ({ ...student }));
	}

	let classes = $state<AssignedClass[]>([]);
	let activeClassKey = $state('');
	let baselineStudents = $state<RosterStudent[]>([]);
	let draftStudents = $state<RosterStudent[]>([]);
	let initialized = $state(false);

	$effect.pre(() => {
		if (!initialized) {
			classes = data.classes.map((cls) => ({ ...cls }));
			activeClassKey = data.classes[0] ? classKey(data.classes[0]) : '';
			baselineStudents = cloneRoster(data.initialRoster);
			draftStudents = cloneRoster(data.initialRoster);
			initialized = true;
		}
	});

	let searchQuery = $state('');
	let loadingRoster = $state(false);
	let loadError = $state<string | null>(null);
	let savedNotice = $state<string | null>(null);

	let showSaveModal = $state(false);
	let savingGrades = $state(false);
	let saveError = $state<string | null>(null);

	let showGradeSheetModal = $state(false);
	let gradeSheetMode = $state<GradeSheetMode>('cumulative');
	let gradeSheetScope = $state<GradeSheetScope>('all');
	let gradeSheetPayload = $state<GradeSheetPayload | null>(null);
	let loadingGradeSheet = $state(false);
	let gradeSheetError = $state<string | null>(null);
	let gradeSheetRequestSeq = 0;
	let exportingFormat = $state<'pdf' | 'xlsx' | null>(null);

	let lockModalScope = $state<LockScope | null>(null);
	let lockingGrades = $state(false);
	let lockError = $state<string | null>(null);

	let pendingGuard = $state<
		{ type: 'switch'; target: AssignedClass } | { type: 'logout' } | null
	>(null);
	let signingOut = $state(false);
	let logoutFormEl = $state<HTMLFormElement | null>(null);

	type BatchActionKind = 'paste' | 'bulk-edit' | 'bulk-clear';
	interface BatchUndoEntry {
		patches: GradeCellPatch[];
		action: BatchActionKind;
	}

	let pasteUndoStack = $state<BatchUndoEntry[]>([]);
	let canShortcutUndo = $state(false);
	let ledgerResetToken = $state(0);

	const activeClass = $derived(classes.find((c) => classKey(c) === activeClassKey) ?? null);
	const dirtyRows = $derived(computeDirtyRows(baselineStudents, draftStudents));
	const graduatingStudentCount = $derived(
		baselineStudents.filter((student) => Boolean(student.graduating)).length
	);

	const invalidCellCount = $derived.by(() => {
		let count = 0;
		for (const student of draftStudents) {
			for (const period of GRADE_PERIODS) {
				const raw = student[period.key];
				if (raw !== undefined && raw.trim() !== '' && !validateGradeValue(raw).ok) {
					count += 1;
				}
			}
		}
		return count;
	});

	const totalChangedCells = $derived(
		dirtyRows.reduce((sum, row) => sum + row.changes.length, 0)
	);
	const isDirty = $derived(dirtyRows.length > 0 || invalidCellCount > 0);

	$effect(() => {
		if (!isDirty) return;
		const handleBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener('beforeunload', handleBeforeUnload);
		return () => window.removeEventListener('beforeunload', handleBeforeUnload);
	});

	function handleCellChange(studentId: string, period: GradePeriodKey, value: string) {
		savedNotice = null;
		canShortcutUndo = false;
		const idx = draftStudents.findIndex((s) => s.id === studentId);
		if (idx === -1) return;
		const nextVal = value === '' ? undefined : value;
		draftStudents[idx] = {
			...draftStudents[idx],
			[period]: nextVal
		};
	}

	function handleRemarkChange(studentId: string, value: string) {
		savedNotice = null;
		canShortcutUndo = false;
		const idx = draftStudents.findIndex((s) => s.id === studentId);
		if (idx === -1) return;
		const nextVal = value === '' ? undefined : value;
		draftStudents[idx] = {
			...draftStudents[idx],
			remark: nextVal
		};
	}

	function applyPatchesToDraft(patches: GradeCellPatch[]) {
		if (patches.length === 0) return;
		const byStudent = new Map<string, Partial<Record<GradePeriodKey, string | undefined>>>();
		for (const patch of patches) {
			let record = byStudent.get(patch.studentId);
			if (!record) {
				record = {};
				byStudent.set(patch.studentId, record);
			}
			record[patch.period] = patch.value === '' ? undefined : patch.value;
		}
		draftStudents = draftStudents.map((student) => {
			const updates = byStudent.get(student.id);
			return updates ? { ...student, ...updates } : student;
		});
	}

	function handleBatchCellChange(
		patches: GradeCellPatch[],
		previousValues?: GradeCellPatch[],
		action: BatchActionKind = 'paste'
	) {
		savedNotice = null;
		applyPatchesToDraft(patches);
		if (previousValues && previousValues.length > 0) {
			pasteUndoStack = [...pasteUndoStack.slice(-9), { patches: previousValues, action }];
			canShortcutUndo = true;
		} else {
			canShortcutUndo = false;
		}
	}

	function handleUndoPaste(): {
		restoredCount: number;
		restoredKeys: string[];
		action: BatchActionKind;
	} | null {
		const top = pasteUndoStack[pasteUndoStack.length - 1];
		if (!top) return null;
		pasteUndoStack = pasteUndoStack.slice(0, -1);
		savedNotice = null;
		applyPatchesToDraft(top.patches);
		canShortcutUndo = pasteUndoStack.length > 0;
		return {
			restoredCount: top.patches.length,
			restoredKeys: top.patches.map((patch) => `${patch.studentId}::${patch.period}`),
			action: top.action
		};
	}

	function handleRevertCell(studentId: string, period: GradePeriodKey) {
		canShortcutUndo = false;
		const orig = baselineStudents.find((s) => s.id === studentId);
		const idx = draftStudents.findIndex((s) => s.id === studentId);
		if (!orig || idx === -1) return;
		draftStudents[idx] = {
			...draftStudents[idx],
			[period]: orig[period]
		};
	}

	function handleRevertRemark(studentId: string) {
		canShortcutUndo = false;
		const orig = baselineStudents.find((s) => s.id === studentId);
		const idx = draftStudents.findIndex((s) => s.id === studentId);
		if (!orig || idx === -1) return;
		draftStudents[idx] = {
			...draftStudents[idx],
			remark: orig.remark
		};
	}

	function handleDiscardAll() {
		draftStudents = cloneRoster(baselineStudents);
		saveError = null;
		pasteUndoStack = [];
		canShortcutUndo = false;
		ledgerResetToken += 1;
	}

	async function loadClassRoster(target: AssignedClass) {
		loadingRoster = true;
		loadError = null;
		savedNotice = null;
		saveError = null;

		try {
			const params = new URLSearchParams({
				code: target.code,
				section: target.section
			});
			const res = await fetch(`/api/roster?${params.toString()}`);
			const payload = (await res.json().catch(() => ({}))) as {
				students?: RosterStudent[];
				error?: string;
			};

			if (res.status === 401) {
				window.location.assign('/login');
				return;
			}
			if (!res.ok || !Array.isArray(payload.students)) {
				throw new Error(payload.error || 'Could not load class roster.');
			}

			activeClassKey = classKey(target);
			baselineStudents = cloneRoster(payload.students);
			draftStudents = cloneRoster(payload.students);
			searchQuery = '';
			showGradeSheetModal = false;
			gradeSheetPayload = null;
			gradeSheetError = null;
			lockModalScope = null;
			lockError = null;
			pasteUndoStack = [];
			canShortcutUndo = false;
			ledgerResetToken += 1;
		} catch (error) {
			loadError =
				error instanceof Error ? error.message : 'Unable to load the selected section.';
		} finally {
			loadingRoster = false;
		}
	}

	function handleSelectClass(target: AssignedClass) {
		if (classKey(target) === activeClassKey || loadingRoster) return;
		if (isDirty) {
			pendingGuard = { type: 'switch', target };
			return;
		}
		void loadClassRoster(target);
	}

	function handleSignOutRequest() {
		if (isDirty) {
			pendingGuard = { type: 'logout' };
			return;
		}
		performLogout();
	}

	function performLogout() {
		signingOut = true;
		logoutFormEl?.requestSubmit();
	}

	function handleGuardDiscard() {
		const action = pendingGuard;
		pendingGuard = null;
		if (!action) return;

		draftStudents = cloneRoster(baselineStudents);
		pasteUndoStack = [];
		canShortcutUndo = false;
		ledgerResetToken += 1;
		if (action.type === 'logout') {
			performLogout();
		} else {
			void loadClassRoster(action.target);
		}
	}

	function isStudentGradedComplete(student: RosterStudent): boolean {
		if (student.grade && student.grade.trim() !== '') return true;
		return Boolean(
			student.prelim?.trim() &&
				student.midterm?.trim() &&
				student.prefinal?.trim() &&
				student.final?.trim()
		);
	}

	async function handleConfirmSave() {
		if (!activeClass || dirtyRows.length === 0 || invalidCellCount > 0) return;
		savingGrades = true;
		saveError = null;

		try {
			const res = await fetch('/api/grades', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					code: activeClass.code,
					section: activeClass.section,
					rows: dirtyRows.map((row) => row.payload)
				})
			});

			const payload = (await res.json().catch(() => ({}))) as
				| BatchSaveResponse
				| { error?: string };

			if (res.status === 401) {
				window.location.assign('/login');
				return;
			}

			if (!res.ok || !('ok' in payload && payload.ok)) {
				const errMsg = 'error' in payload ? payload.error : undefined;
				throw new Error(errMsg || 'Failed to save grades.');
			}

			const updatedById = new Map(payload.students.map((s) => [s.id, s]));

			const mergeUpdated = (list: RosterStudent[]) =>
				list.map((student) => {
					const saved = updatedById.get(student.id);
					if (!saved) return student;
					return {
						...student,
						prelim: saved.prelim,
						midterm: saved.midterm,
						prefinal: saved.prefinal,
						final: saved.final,
						grade: saved.grade,
						remark: saved.remark
					};
				});

			baselineStudents = mergeUpdated(baselineStudents);
			draftStudents = mergeUpdated(draftStudents);
			pasteUndoStack = [];
			canShortcutUndo = false;
			ledgerResetToken += 1;

			const completeCount = baselineStudents.filter(isStudentGradedComplete).length;
			classes = classes.map((cls) =>
				classKey(cls) === activeClassKey
					? { ...cls, gradedComplete: completeCount }
					: cls
			);

			// Refresh class summary counts from server when available without blocking UX
			void fetch('/api/classes')
				.then((r) => (r.ok ? r.json() : null))
				.then((body: { classes?: AssignedClass[] } | null) => {
					if (body?.classes) {
						classes = body.classes;
					}
				})
				.catch(() => {});

			showSaveModal = false;
			savedNotice = `Saved updates for ${payload.updated} ${
				payload.updated === 1 ? 'student' : 'students'
			} in ${activeClass.displayCode || activeClass.code} · ${activeClass.section}.`;
		} catch (error) {
			saveError =
				error instanceof Error
					? error.message
					: 'Unexpected error while saving grades. Your draft edits remain intact.';
		} finally {
			savingGrades = false;
		}
	}

	async function fetchGradeSheet(mode: GradeSheetMode, scope: GradeSheetScope) {
		if (!activeClass) return;
		const requestSeq = ++gradeSheetRequestSeq;
		gradeSheetMode = mode;
		gradeSheetScope = scope;
		loadingGradeSheet = true;
		gradeSheetError = null;

		try {
			const params = new URLSearchParams({
				code: activeClass.code,
				section: activeClass.section,
				mode,
				scope
			});
			const res = await fetch(`/api/gradesheet?${params.toString()}`);
			const payload = (await res.json().catch(() => ({}))) as
				| GradeSheetPayload
				| { error?: string };

			if (res.status === 401) {
				window.location.assign('/login');
				return;
			}
			if (requestSeq !== gradeSheetRequestSeq) return;

			if (!res.ok || !('rows' in payload && Array.isArray(payload.rows))) {
				const errMsg = 'error' in payload ? payload.error : undefined;
				throw new Error(errMsg || 'Unable to load the official grade sheet.');
			}

			gradeSheetPayload = payload;
		} catch (error) {
			if (requestSeq !== gradeSheetRequestSeq) return;
			gradeSheetError =
				error instanceof Error ? error.message : 'Unable to load the official grade sheet.';
		} finally {
			if (requestSeq === gradeSheetRequestSeq) {
				loadingGradeSheet = false;
			}
		}
	}

	function handleOpenGradeSheet(mode: GradeSheetMode, scope: GradeSheetScope) {
		if (!activeClass) return;
		showGradeSheetModal = true;
		gradeSheetPayload = null;
		void fetchGradeSheet(mode, scope);
	}

	function handleCloseGradeSheet() {
		gradeSheetRequestSeq += 1;
		showGradeSheetModal = false;
		loadingGradeSheet = false;
		gradeSheetError = null;
	}

	function triggerBlobDownload(bytes: Uint8Array, mimeType: string, filename: string) {
		const blob = new Blob([bytes.slice()], { type: mimeType });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	function downloadGradeSheetFile(payload: GradeSheetPayload, format: 'pdf' | 'xlsx') {
		try {
			if (format === 'pdf') {
				const bytes = buildGradeSheetPdf(payload);
				const filename = buildPdfFilename(
					payload.activeClass,
					payload.term,
					payload.mode,
					payload.scope
				);
				triggerBlobDownload(bytes, 'application/pdf', filename);
				savedNotice = `Exported ${filename}`;
				return;
			}

			const bytes = buildGradeSheetXlsx(payload);
			const filename = buildExcelFilename(
				payload.activeClass,
				payload.term,
				payload.mode,
				payload.scope
			);
			triggerBlobDownload(
				bytes,
				'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				filename
			);
			savedNotice = `Exported ${filename}`;
		} catch (error) {
			loadError =
				error instanceof Error
					? error.message
					: `Unable to generate the ${format === 'pdf' ? 'PDF' : 'Excel'} grade sheet.`;
		}
	}

	async function handleDirectExport(
		format: 'pdf' | 'xlsx',
		mode: GradeSheetMode = 'cumulative',
		scope: GradeSheetScope = 'all'
	) {
		if (!activeClass || exportingFormat !== null) return;
		exportingFormat = format;
		loadError = null;

		try {
			const params = new URLSearchParams({
				code: activeClass.code,
				section: activeClass.section,
				mode,
				scope
			});
			const res = await fetch(`/api/gradesheet?${params.toString()}`);
			const payload = (await res.json().catch(() => ({}))) as
				| GradeSheetPayload
				| { error?: string };

			if (res.status === 401) {
				window.location.assign('/login');
				return;
			}
			if (!res.ok || !('rows' in payload && Array.isArray(payload.rows))) {
				const errMsg = 'error' in payload ? payload.error : undefined;
				throw new Error(errMsg || 'Unable to fetch saved grades for export.');
			}

			downloadGradeSheetFile(payload, format);
		} catch (error) {
			loadError =
				error instanceof Error
					? error.message
					: `Unable to export the ${format === 'pdf' ? 'PDF' : 'Excel'} grade sheet.`;
		} finally {
			exportingFormat = null;
		}
	}

	function handleRequestLock(scope: LockScope) {
		if (!activeClass) return;
		lockError = null;
		lockModalScope = scope;
	}

	function handleReviewSaveFromLock() {
		lockModalScope = null;
		lockError = null;
		saveError = null;
		if (invalidCellCount === 0 && dirtyRows.length > 0) {
			showSaveModal = true;
		}
	}

	async function handleConfirmLock() {
		if (!activeClass || !lockModalScope || isDirty) return;
		const targetScope = lockModalScope;
		lockingGrades = true;
		lockError = null;

		try {
			const res = await fetch('/api/lock', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					code: activeClass.code,
					section: activeClass.section,
					scope: targetScope
				})
			});

			const payload = (await res.json().catch(() => ({}))) as
				| LockSectionResponse
				| { error?: string };

			if (res.status === 401) {
				window.location.assign('/login');
				return;
			}
			if (!res.ok || !('ok' in payload && payload.ok)) {
				const errMsg = 'error' in payload ? payload.error : undefined;
				throw new Error(errMsg || 'Unable to lock section grades.');
			}

			classes = classes.map((cls) =>
				classKey(cls) === activeClassKey
					? {
							...cls,
							locked: payload.locked,
							lockGraduating: payload.lockGraduating
						}
					: cls
			);

			lockModalScope = null;
			pasteUndoStack = [];
			canShortcutUndo = false;
			ledgerResetToken += 1;
			const displayCode = activeClass.displayCode || activeClass.code;
			savedNotice =
				targetScope === 'all'
					? `All grades locked for ${displayCode} · ${activeClass.section}.`
					: `Graduating student grades locked for ${displayCode} · ${activeClass.section}.`;
		} catch (error) {
			lockError =
				error instanceof Error ? error.message : 'Unexpected error while locking grades.';
		} finally {
			lockingGrades = false;
		}
	}
</script>

<svelte:head>
	<title>
		{activeClass ? `${activeClass.code} · ${activeClass.section} — ` : ''}Faculty Gradebook
	</title>
</svelte:head>

<form method="POST" action="/logout" bind:this={logoutFormEl} class="hidden" aria-hidden="true"></form>

<div class="no-print min-h-dvh bg-canvas {isDirty ? 'pb-24' : 'pb-10'}">
	<TopBar
		faculty={data.faculty}
		term={data.term}
		mode={data.mode}
		{signingOut}
		onSignOut={handleSignOutRequest}
	/>

	<SubjectRail
		{classes}
		activeKey={activeClassKey}
		loading={loadingRoster}
		onSelect={handleSelectClass}
	/>

	<main class="mx-auto max-w-[1440px] space-y-4 px-4 pt-5 sm:px-6">
		{#if loadError}
			<div
				role="alert"
				class="flex items-center justify-between gap-3 rounded-xl border border-error-border bg-error-bg px-4 py-3 text-sm text-error-fg"
			>
				<div class="flex items-center gap-2.5">
					<AlertCircle class="h-4 w-4 shrink-0" strokeWidth={2} />
					<p>{loadError}</p>
				</div>
				<button
					type="button"
					onclick={() => (loadError = null)}
					class="rounded px-2 py-1 text-xs font-semibold hover:bg-surface/60"
				>
					Dismiss
				</button>
			</div>
		{/if}

		{#if savedNotice}
			<div
				role="status"
				class="flex items-center justify-between gap-3 rounded-xl border border-saved-border bg-saved-bg px-4 py-3 text-sm text-saved-fg"
			>
				<div class="flex items-center gap-2.5">
					<CheckCircle2 class="h-4 w-4 shrink-0" strokeWidth={2} />
					<p class="font-medium">{savedNotice}</p>
				</div>
				<button
					type="button"
					onclick={() => (savedNotice = null)}
					class="rounded px-2 py-1 text-xs font-semibold hover:bg-surface/60"
				>
					Dismiss
				</button>
			</div>
		{/if}

		{#if activeClass}
			<GradeLedger
				{activeClass}
				{baselineStudents}
				{draftStudents}
				{searchQuery}
				{loadingRoster}
				canUndoPaste={pasteUndoStack.length > 0}
				{canShortcutUndo}
				resetToken={ledgerResetToken}
				dirtyCount={dirtyRows.length}
				onSearchChange={(v) => (searchQuery = v)}
				onCellChange={handleCellChange}
				onRemarkChange={handleRemarkChange}
				onBatchCellChange={handleBatchCellChange}
				onUndoPaste={handleUndoPaste}
				onRevertCell={handleRevertCell}
				onRevertRemark={handleRevertRemark}
				onPrintSheet={handleOpenGradeSheet}
				onExportPdf={(mode, scope) => void handleDirectExport('pdf', mode, scope)}
				onExportExcel={(mode, scope) => void handleDirectExport('xlsx', mode, scope)}
				{exportingFormat}
				onRequestLock={handleRequestLock}
			/>
		{:else}
			<div class="rounded-xl border border-hairline bg-surface px-6 py-12 text-center">
				<h2 class="text-base font-bold text-ink">No Assigned Classes Found</h2>
				<p class="mt-1 text-sm text-ink-secondary">
					Your faculty account currently has no assigned sections in {data.term.label}.
				</p>
			</div>
		{/if}
	</main>
</div>

{#if isDirty}
	<div
		role="region"
		aria-label="Unsaved grade changes"
		class="no-print fixed inset-x-0 bottom-0 z-40 border-t border-dirty-border/60 bg-dirty-bg px-4 py-3 shadow-lg sm:px-6"
	>
		<div
			class="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3"
		>
			<div class="flex items-center gap-2.5 text-sm text-dirty-fg">
				<span class="h-2.5 w-2.5 shrink-0 rounded-full bg-dirty-fg" aria-hidden="true"></span>
				{#if invalidCellCount > 0}
					<p class="font-semibold tabular-nums">
						{invalidCellCount} invalid grade {invalidCellCount === 1 ? 'entry' : 'entries'} — complete or press Esc before saving
					</p>
				{:else}
					<p class="font-semibold tabular-nums">
						{totalChangedCells} unsaved {totalChangedCells === 1 ? 'change' : 'changes'} across
						{dirtyRows.length} {dirtyRows.length === 1 ? 'student' : 'students'}
					</p>
				{/if}
			</div>

			<div class="flex flex-wrap items-center gap-2.5">
				<button
					type="button"
					onclick={handleDiscardAll}
					class="btn-press inline-flex items-center gap-1.5 rounded-lg border border-dirty-fg/40 bg-surface px-3.5 py-2 text-xs font-semibold text-dirty-fg hover:bg-surface/80 sm:text-sm"
				>
					<RotateCcw class="h-3.5 w-3.5" strokeWidth={2} />
					<span>Discard All</span>
				</button>
				<button
					type="button"
					disabled={invalidCellCount > 0 || dirtyRows.length === 0}
					onclick={() => {
						saveError = null;
						showSaveModal = true;
					}}
					class="btn-press inline-flex items-center gap-1.5 rounded-lg bg-crimson px-4 py-2 text-xs font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
				>
					<Save class="h-3.5 w-3.5" strokeWidth={2} />
					<span>Review &amp; Save Changes</span>
				</button>
			</div>
		</div>
	</div>
{/if}

{#if activeClass}
	<SaveConfirmModal
		open={showSaveModal}
		{activeClass}
		term={data.term}
		mode={data.mode}
		{dirtyRows}
		saving={savingGrades}
		errorMessage={saveError}
		onCancel={() => {
			if (!savingGrades) showSaveModal = false;
		}}
		onConfirm={handleConfirmSave}
	/>

	<LockConfirmModal
		open={lockModalScope !== null}
		scope={lockModalScope}
		{activeClass}
		term={data.term}
		totalStudents={baselineStudents.length}
		graduatingStudents={graduatingStudentCount}
		dirtyCount={dirtyRows.length}
		{invalidCellCount}
		locking={lockingGrades}
		errorMessage={lockError}
		onCancel={() => {
			if (!lockingGrades) {
				lockModalScope = null;
				lockError = null;
			}
		}}
		onReviewSaveFirst={handleReviewSaveFromLock}
		onConfirm={handleConfirmLock}
	/>

	<GradeSheetPrintModal
		open={showGradeSheetModal}
		mode={gradeSheetMode}
		scope={gradeSheetScope}
		payload={gradeSheetPayload}
		loading={loadingGradeSheet}
		errorMessage={gradeSheetError}
		hasUnsavedChanges={isDirty}
		onChangeMode={(nextMode) => void fetchGradeSheet(nextMode, gradeSheetScope)}
		onChangeScope={(nextScope) => void fetchGradeSheet(gradeSheetMode, nextScope)}
		onDownloadPdf={(payload) => downloadGradeSheetFile(payload, 'pdf')}
		onExportExcel={(payload) => downloadGradeSheetFile(payload, 'xlsx')}
		onRetry={() => void fetchGradeSheet(gradeSheetMode, gradeSheetScope)}
		onClose={handleCloseGradeSheet}
	/>
{/if}

<UnsavedSwitchModal
	open={pendingGuard !== null}
	title={pendingGuard?.type === 'logout'
		? 'Sign out with unsaved grades?'
		: 'Switch section with unsaved grades?'}
	description={pendingGuard?.type === 'logout'
		? 'Signing out now will discard your unsubmitted grade edits in the current section.'
		: pendingGuard
			? `Switching to ${pendingGuard.target.code} · ${pendingGuard.target.section} will discard your unsubmitted grade edits in the current section.`
			: ''}
	dirtyCount={totalChangedCells || invalidCellCount}
	confirmLabel={pendingGuard?.type === 'logout' ? 'Discard & Sign Out' : 'Discard & Switch'}
	onStay={() => (pendingGuard = null)}
	onDiscard={handleGuardDiscard}
/>
