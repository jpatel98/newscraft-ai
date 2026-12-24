<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { fly, scale } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import Send from 'lucide-svelte/icons/send-horizontal';
	import Paperclip from 'lucide-svelte/icons/paperclip';
	import FileText from 'lucide-svelte/icons/file-text';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import X from 'lucide-svelte/icons/x';
	import { chat } from '$lib/stores/chat.svelte';
	import { filterSlashCommands, parseSlashCommand } from '$lib/utils/slash';
	import { localAgentCommands } from '$lib/utils/agent-commands';
	import {
		composerDraftStorageKey,
		readComposerDraft,
		writeComposerDraft
	} from '$lib/utils/composer-drafts';
	import {
		resizeImage,
		MAX_TOTAL_BYTES,
		ImageTooLargeError,
		UnsupportedImageError,
		type ResizedImage
	} from '$lib/utils/image-resize';
	import type { ChatCommand, ContentPart, AgentCommand, MessageContent } from '$lib/types';
	import {
		documentStateLabel,
		isPdfFile,
		pdfSelectionError,
		type ComposerDocumentAttachment,
		type DocumentUploadControls
	} from './journalist-ui';

	interface Props {
		onSend?: (
			content: MessageContent,
			command?: ChatCommand,
			documentIds?: string[]
		) => Promise<void> | void;
		disabled?: boolean;
		placeholder?: string;
		draftKey?: string | null;
		projectId?: string | null;
		documentsEnabled?: boolean;
		documentAttachments?: ComposerDocumentAttachment[];
		onDocumentUpload?: (
			file: File,
			controls: DocumentUploadControls
		) => Promise<Partial<ComposerDocumentAttachment> | void> | Partial<ComposerDocumentAttachment> | void;
		onDocumentRemove?: (document: ComposerDocumentAttachment) => Promise<void> | void;
	}
	let {
		onSend,
		disabled = false,
		placeholder = 'Message NewsCraft',
		draftKey = 'new',
		projectId = null,
		documentsEnabled = false,
		documentAttachments = $bindable([]),
		onDocumentUpload,
		onDocumentRemove
	}: Props = $props();

	const SEND_FAILURE_MESSAGE = "Couldn't send. Your draft is still here.";
	const CREATE_FAILURE_MESSAGE = "Couldn't start a new chat. Your draft is still here.";
	const PDF_UPLOAD_FAILURE_MESSAGE = "Couldn't process that PDF. Your draft is still here.";

	interface Attachment {
		id: string;
		name: string;
		state: 'compressing' | 'ready' | 'error';
		image?: ResizedImage;
		error?: string;
	}

	let value = $state('');
	let textarea: HTMLTextAreaElement | undefined = $state();
	let busy = $state(false);
	let fileInput: HTMLInputElement | undefined = $state();
	let attachments = $state<Attachment[]>([]);
	let dropActive = $state(false);
	let attachError = $state<string | null>(null);
	let commands = $state<AgentCommand[]>(localAgentCommands());
	let commandsLoaded = $state(true);
	let slashIndex = $state(0);
	let slashMenu: HTMLDivElement | undefined = $state();
	let slashIndicator = $state<{ top: number; height: number } | null>(null);
	let mounted = $state(false);
	let hydratedDraftStorageKey = $state<string | null | undefined>(undefined);

	const draftStorageKey = $derived(composerDraftStorageKey(draftKey));

	const slashToken = $derived.by(() => {
		if (attachments.length > 0 || documentAttachments.length > 0) return null;
		const match = value.match(/^\/([A-Za-z0-9_-]*)$/);
		return match ? match[1] : null;
	});
	const slashRows = $derived.by(() =>
		slashToken == null ? [] : filterSlashCommands(commands, slashToken)
	);
	const slashOpen = $derived(slashToken != null && slashRows.length > 0);

	// Browsers with `field-sizing: content` grow the textarea in CSS; skipping the
	// JS fallback there avoids a forced layout read on every keystroke.
	const cssAutosize =
		typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');

	function autosize() {
		if (!textarea || cssAutosize) return;
		textarea.style.height = 'auto';
		textarea.style.height = textarea.scrollHeight + 'px';
	}

	function draftStorage(): Storage | null {
		if (typeof window === 'undefined') return null;
		try {
			return window.localStorage;
		} catch {
			return null;
		}
	}

	function hydrateDraft() {
		const key = draftStorageKey;
		if (!mounted || hydratedDraftStorageKey === key) return;
		const firstHydration = hydratedDraftStorageKey === undefined;
		const currentValue = value;
		hydratedDraftStorageKey = key;
		if (firstHydration && currentValue.trim().length > 0) {
			writeComposerDraft(draftStorage(), key, currentValue);
		} else {
			value = readComposerDraft(draftStorage(), key);
		}
		attachments = [];
		documentAttachments = [];
		attachError = null;
		queueMicrotask(autosize);
	}

	$effect(() => {
		value;
		queueMicrotask(autosize);
	});

	onMount(() => {
		mounted = true;
		hydrateDraft();
		autosize();
	});

	$effect(() => {
		void draftStorageKey;
		hydrateDraft();
	});

	$effect(() => {
		value;
		if (!mounted || hydratedDraftStorageKey !== draftStorageKey) return;
		writeComposerDraft(draftStorage(), draftStorageKey, value);
	});

	$effect(() => {
		void slashToken;
		slashIndex = 0;
	});

	$effect(() => {
		if (!slashMenu || !slashOpen) return;
		slashRows;
		slashIndex;
		queueMicrotask(() => {
			const row = slashMenu?.querySelector<HTMLElement>(`[data-slash-index="${slashIndex}"]`);
			if (!row) return;
			slashIndicator = { top: row.offsetTop, height: row.offsetHeight };
			row.scrollIntoView({ block: 'nearest' });
		});
	});

	$effect(() => {
		if (!slashOpen) slashIndicator = null;
	});

	$effect(() => {
		const recall = chat.editRequest;
		if (recall != null && !value) {
			value = recall;
			chat.consumeEdit();
			queueMicrotask(() => {
				textarea?.focus();
				autosize();
			});
		}
	});

	export function focus() {
		textarea?.focus();
	}

	export function setValue(next: string) {
		value = next;
		queueMicrotask(() => {
			textarea?.focus();
			autosize();
		});
	}

	function newAttachmentId(): string {
		return 'att-' + Math.random().toString(36).slice(2, 9);
	}

	function snapshotAttachments(): Attachment[] {
		return attachments.map((a) => ({ ...a, image: a.image ? { ...a.image } : undefined }));
	}

	function snapshotDocuments(): ComposerDocumentAttachment[] {
		return documentAttachments.map((document) => ({ ...document }));
	}

	function readyDocumentIds(documents = documentAttachments): string[] {
		return documents
			.filter(
				(document): document is ComposerDocumentAttachment & { documentId: string } =>
					document.state === 'ready' && Boolean(document.documentId)
			)
			.map((document) => document.documentId);
	}

	export function getReadyDocumentIds(): string[] {
		return readyDocumentIds();
	}

	function updateDocumentAttachment(
		id: string,
		patch: Partial<ComposerDocumentAttachment>
	) {
		documentAttachments = documentAttachments.map((document) =>
			document.id === id ? { ...document, ...patch, id: document.id } : document
		);
	}

	export function updateDocument(
		id: string,
		patch: Partial<ComposerDocumentAttachment>
	) {
		updateDocumentAttachment(id, patch);
	}

	function restoreFailedSend(
		sentValue: string,
		sentAttachments: Attachment[],
		sentDocuments: ComposerDocumentAttachment[] = []
	) {
		value = sentValue;
		attachments = sentAttachments;
		documentAttachments = sentDocuments;
		attachError = SEND_FAILURE_MESSAGE;
		queueMicrotask(() => {
			textarea?.focus();
			autosize();
		});
	}

	async function ingestPdf(file: File) {
		const id = newAttachmentId();
		const document: ComposerDocumentAttachment = {
			id,
			name: file.name,
			bytes: file.size,
			state: 'uploading'
		};
		documentAttachments = [...documentAttachments, document];

		if (!onDocumentUpload) {
			updateDocumentAttachment(id, {
				state: 'failed',
				error: 'Upload unavailable'
			});
			attachError = PDF_UPLOAD_FAILURE_MESSAGE;
			return;
		}

		try {
			const result = await onDocumentUpload(file, {
				id,
				update: (patch) => updateDocumentAttachment(id, patch)
			});
			if (result) updateDocumentAttachment(id, result);
			const current = documentAttachments.find((item) => item.id === id);
			if (current?.state === 'uploading') updateDocumentAttachment(id, { state: 'processing' });
		} catch {
			updateDocumentAttachment(id, {
				state: 'failed',
				error: 'Processing failed'
			});
			attachError = PDF_UPLOAD_FAILURE_MESSAGE;
		}
	}

	async function ingestFiles(files: File[]) {
		attachError = null;
		const accepted = files.filter((f) => f.type.startsWith('image/'));
		const pdfs = files.filter(isPdfFile);
		const rejected = files.length - accepted.length - pdfs.length;
		const errors: string[] = [];
		if (rejected > 0) errors.push(documentsEnabled ? 'Only images and PDFs are allowed.' : 'Only image files are allowed.');
		if (pdfs.length > 0 && !documentsEnabled) errors.push('PDF attachments are not available in this chat.');
		const pdfError = documentsEnabled
			? pdfSelectionError(pdfs, documentAttachments.length)
			: null;
		if (pdfError) errors.push(pdfError);

		for (const file of accepted) {
			const att: Attachment = {
				id: newAttachmentId(),
				name: file.name,
				state: 'compressing'
			};
			attachments = [...attachments, att];
			try {
				const image = await resizeImage(file);
				att.image = image;
				att.state = 'ready';
			} catch (e) {
				att.state = 'error';
				if (e instanceof UnsupportedImageError) att.error = 'not an image';
				else if (e instanceof ImageTooLargeError) att.error = 'too large after resize';
				else att.error = 'compress failed';
			}
			attachments = [...attachments];
		}

		if (documentsEnabled && !pdfError) {
			for (const file of pdfs) await ingestPdf(file);
		}
		if (errors.length > 0) attachError = errors[0];
	}

	function clipboardImageFiles(data: DataTransfer | null): File[] {
		if (!data) return [];
		const directFiles = Array.from(data.files).filter((f) => f.type.startsWith('image/'));
		if (directFiles.length > 0) return directFiles;
		return Array.from(data.items)
			.filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
			.map((item) => item.getAsFile())
			.filter((file): file is File => !!file && file.type.startsWith('image/'));
	}

	function insertPastedText(text: string) {
		if (!textarea || !text) return;
		const start = textarea.selectionStart ?? value.length;
		const end = textarea.selectionEnd ?? value.length;
		value = value.slice(0, start) + text + value.slice(end);
		const cursor = start + text.length;
		queueMicrotask(() => {
			textarea?.focus();
			textarea?.setSelectionRange(cursor, cursor);
			autosize();
		});
	}

	function onPaste(e: ClipboardEvent) {
		const files = clipboardImageFiles(e.clipboardData);
		if (files.length === 0) return;
		const pastedText = e.clipboardData?.getData('text/plain') ?? '';
		e.preventDefault();
		insertPastedText(pastedText);
		void ingestFiles(files);
	}

	function onFilePick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input.files ? Array.from(input.files) : [];
		input.value = '';
		if (files.length) void ingestFiles(files);
	}

	function removeAttachment(id: string) {
		attachments = attachments.filter((a) => a.id !== id);
	}

	async function removeDocument(document: ComposerDocumentAttachment) {
		const index = documentAttachments.findIndex((item) => item.id === document.id);
		documentAttachments = documentAttachments.filter((item) => item.id !== document.id);
		try {
			await onDocumentRemove?.(document);
		} catch {
			const restored = [...documentAttachments];
			restored.splice(Math.max(0, index), 0, document);
			documentAttachments = restored;
			attachError = "Couldn't remove that PDF. Try again.";
		}
	}

	function onPaperclip() {
		fileInput?.click();
	}

	function onDragOver(e: DragEvent) {
		if (!e.dataTransfer) return;
		const hasFile = Array.from(e.dataTransfer.items).some((i) => i.kind === 'file');
		if (!hasFile) return;
		e.preventDefault();
		dropActive = true;
	}
	function onDragLeave() {
		dropActive = false;
	}
	function onDrop(e: DragEvent) {
		dropActive = false;
		if (!e.dataTransfer) return;
		const files = Array.from(e.dataTransfer.files);
		if (!files.length) return;
		e.preventDefault();
		void ingestFiles(files);
	}

	function buildContent(): MessageContent | null {
		const text = value.trim();
		const ready = attachments.filter((a) => a.state === 'ready' && a.image);
		if (!text && ready.length === 0 && readyDocumentIds().length === 0) return null;
		if (!text && ready.length === 0) return 'Summarize the attached PDF.';
		if (ready.length === 0) return text;
		const parts: ContentPart[] = [];
		if (text) parts.push({ type: 'text', text });
		for (const a of ready) {
			parts.push({ type: 'image_url', image_url: { url: a.image!.dataUrl } });
		}
		return parts;
	}

	function totalBytes(content: MessageContent): number {
		if (typeof content === 'string') return new Blob([content]).size;
		let n = 0;
		for (const p of content) {
			if (p.type === 'text') n += new Blob([p.text]).size;
			else n += p.image_url.url.length;
		}
		return n;
	}

	async function send() {
		if (disabled) return;
		if (attachments.some((a) => a.state === 'compressing')) return;
		if (documentAttachments.some((document) => document.state !== 'ready')) return;
		const content = buildContent();
		if (content == null) return;

		if (typeof content !== 'string' && totalBytes(content) > MAX_TOTAL_BYTES) {
			attachError = 'Attachments too large — remove one and try again.';
			return;
		}

		if (onSend) {
			const sentValue = value;
			const sentAttachments = snapshotAttachments();
			const sentDocuments = snapshotDocuments();
			const sentDocumentIds = readyDocumentIds(sentDocuments);
			const parsed = typeof content === 'string' ? parseSlashCommand(content) : null;
			const matched = parsed
				? commands.find((cmd) => cmd.slash.toLowerCase() === parsed.slash)
				: undefined;
			const command: ChatCommand | undefined = matched
				? { slash: matched.slash, kind: matched.kind, raw: parsed!.raw }
				: undefined;
			value = '';
			attachments = [];
			documentAttachments = [];
			attachError = null;
			// The draft is gone from storage as soon as the send starts; a failed
			// send restores it through restoreFailedSend and the draft effect.
			writeComposerDraft(draftStorage(), draftStorageKey, '');
			try {
				void Promise.resolve(onSend(content, command, sentDocumentIds)).catch(() => {
					restoreFailedSend(sentValue, sentAttachments, sentDocuments);
				});
			} catch {
				restoreFailedSend(sentValue, sentAttachments, sentDocuments);
			}
			queueMicrotask(() => textarea?.focus());
			return;
		}
		if (busy) return;
		if (documentAttachments.length > 0) {
			attachError = 'PDFs can be sent after the chat opens.';
			return;
		}
		busy = true;
		const submittedDraftKey = draftStorageKey;
		try {
			const r = await fetch('/api/conversations', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ projectId })
			});
			if (!r.ok) throw new Error('create conversation failed');
			const { id } = (await r.json()) as { id: string };
			if (typeof content === 'string') {
				await goto(`/c/${id}#p=${encodeURIComponent(content)}`);
				value = '';
			} else {
				// Stash multimodal content for the destination page to pick up; the
				// hash-fragment handoff only carries strings.
				try {
					sessionStorage.setItem('agent:pending:' + id, JSON.stringify(content));
				} catch {
					/* sessionStorage full or disabled — fall back to text only */
				}
				await goto(`/c/${id}#p=`);
				value = '';
				attachments = [];
			}
			// Navigation unmounts this composer before its draft effect can run, so
			// clear the submitted draft explicitly for every draft key (home "new"
			// included), otherwise the next visit prefills the already-sent prompt.
			writeComposerDraft(draftStorage(), submittedDraftKey, '');
		} catch {
			attachError = CREATE_FAILURE_MESSAGE;
			queueMicrotask(() => {
				textarea?.focus();
				autosize();
			});
		} finally {
			busy = false;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (slashOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				slashIndex = (slashIndex + 1) % slashRows.length;
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				slashIndex = (slashIndex - 1 + slashRows.length) % slashRows.length;
				return;
			}
			if (e.key === 'Tab' || e.key === 'Enter') {
				e.preventDefault();
				selectSlash(slashRows[slashIndex]);
				return;
			}
		}
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send();
			return;
		}
		if (e.key === 'Escape' && document.activeElement === textarea) {
			textarea?.blur();
			e.preventDefault();
			e.stopPropagation();
		}
	}

	function selectSlash(cmd: AgentCommand) {
		value = `${cmd.slash} `;
		queueMicrotask(() => {
			textarea?.focus();
			autosize();
		});
	}

	const compressing = $derived(attachments.some((a) => a.state === 'compressing'));
	const documentsProcessing = $derived(
		documentAttachments.some(
			(document) => document.state === 'uploading' || document.state === 'processing'
		)
	);
	const documentsFailed = $derived(
		documentAttachments.some((document) => document.state === 'failed')
	);
	const documentsBlocked = $derived(
		documentAttachments.some(
			(document) => document.state !== 'ready' || !document.documentId
		)
	);
	const canSend = $derived(
		!busy &&
			!disabled &&
			!compressing &&
			!documentsBlocked &&
			(value.trim().length > 0 ||
				attachments.some((a) => a.state === 'ready') ||
				readyDocumentIds().length > 0)
	);
	const showInterruptHint = $derived(chat.streaming && value.trim().length > 0);
	/** Visual only: the send button shows a spinner while a chat is being created
	 * or a reply is streaming with nothing typed, and lights up once sendable. */
	const sendState = $derived(
		busy || (chat.streaming && !canSend) ? 'working' : canSend ? 'ready' : 'idle'
	);
</script>

<form
	onsubmit={(e) => {
		e.preventDefault();
		send();
	}}
>
	<input
		bind:this={fileInput}
		type="file"
		accept={documentsEnabled ? 'image/*,application/pdf,.pdf' : 'image/*'}
		multiple
		onchange={onFilePick}
		style="display:none"
		aria-hidden="true"
		tabindex="-1"
	/>
	<div
		class="composer-wrap"
		class:composer-wrap--drop={dropActive}
		data-drop-label={documentsEnabled ? 'Drop image or PDF to attach' : 'Drop image to attach'}
		ondragover={onDragOver}
		ondragleave={onDragLeave}
		ondrop={onDrop}
		role="presentation"
	>
		{#if documentsEnabled && documentAttachments.length > 0}
			<div class="composer__documents" aria-label="Attached PDFs">
				{#each documentAttachments as document (document.id)}
					<div
						class="composer__document"
						class:composer__document--failed={document.state === 'failed'}
						data-state={document.state}
						animate:flip={{ duration: 200, easing: cubicOut }}
						in:fly={{ y: 6, duration: 200, easing: cubicOut }}
						out:scale={{ start: 0.96, duration: 120 }}
					>
						<div class="composer__document__icon" aria-hidden="true">
							{#if document.state === 'uploading' || document.state === 'processing'}
								<LoaderCircle class="composer__document__spinner" size="16" strokeWidth={1.7} />
							{:else}
								<FileText size="16" strokeWidth={1.7} />
							{/if}
						</div>
						<div class="composer__document__body">
							<span class="composer__document__name" title={document.name}>{document.name}</span>
							<span class="composer__document__state" role="status">
								{documentStateLabel(document)}
							</span>
						</div>
						<button
							type="button"
							class="composer__document__remove"
							onclick={() => void removeDocument(document)}
							aria-label="Remove {document.name}"
							title="Remove PDF"
						>
							<X size="13" strokeWidth={2} aria-hidden="true" />
						</button>
					</div>
				{/each}
			</div>
		{/if}
		{#if attachments.length > 0}
			<div class="composer__attachments" aria-label="Attached images">
				{#each attachments as a (a.id)}
					<div
						class="composer__att"
						class:composer__att--error={a.state === 'error'}
						title={a.name}
						animate:flip={{ duration: 200, easing: cubicOut }}
						in:scale={{ start: 0.86, duration: 200, easing: cubicOut }}
						out:scale={{ start: 0.86, duration: 120 }}
					>
						{#if a.state === 'ready' && a.image}
							<img class="composer__att__thumb composer__att__thumb--ready" src={a.image.dataUrl} alt={a.name} />
						{:else}
							<div class="composer__att__thumb composer__att__thumb--ph">
								{#if a.state === 'compressing'}compressing…{:else}error{/if}
							</div>
						{/if}
						<button
							type="button"
							class="composer__att__remove"
							onclick={() => removeAttachment(a.id)}
							aria-label="Remove {a.name}"
						>
							<X size="12" strokeWidth={2} />
						</button>
						<div class="composer__att__meta">
							{#if a.state === 'ready' && a.image}
								{Math.round(a.image.bytes / 1024)} KB
							{:else if a.state === 'error'}
								{a.error}
							{:else}
								…
							{/if}
						</div>
					</div>
				{/each}
			</div>
		{/if}
		{#if attachError}
			<div class="composer__error" role="alert" in:fly={{ y: 4, duration: 160, easing: cubicOut }}>
				{attachError}
			</div>
		{/if}
		{#if slashOpen}
			<div
				class="slash-menu"
				bind:this={slashMenu}
				role="listbox"
				aria-label="Slash commands"
			>
				<span
					class="slash-menu__indicator"
					class:slash-menu__indicator--ready={slashIndicator != null}
					style:transform="translateY({slashIndicator?.top ?? 0}px)"
					style:height="{slashIndicator?.height ?? 0}px"
					aria-hidden="true"
				></span>
				{#each slashRows as cmd, i (cmd.slash)}
					<button
						type="button"
						class="slash-menu__row"
						class:slash-menu__row--active={i === slashIndex}
						role="option"
						aria-selected={i === slashIndex}
						data-slash-index={i}
						onmousemove={() => (slashIndex = i)}
						onclick={() => selectSlash(cmd)}
					>
						<span class="slash-menu__main">
							<span class="slash-menu__slash">{cmd.slash}</span>
							<span class="slash-menu__kind">{cmd.kind === 'skill' ? 'skill' : cmd.category}</span>
						</span>
						<span class="slash-menu__desc">{cmd.description}</span>
					</button>
				{/each}
				{#if commandsLoaded}
					<div class="slash-menu__hint">
						<span>Tab or Enter to insert</span>
						<span>{slashRows.length} command{slashRows.length === 1 ? '' : 's'}</span>
					</div>
				{/if}
			</div>
		{/if}
		<div class="composer" class:composer--busy={busy}>
			<button
				type="button"
				class="composer__icon-btn"
				onclick={onPaperclip}
				disabled={disabled || busy}
				aria-label={documentsEnabled ? 'Attach image or PDF' : 'Attach image'}
				title={documentsEnabled ? 'Attach image or PDF' : 'Attach image'}
			>
				<Paperclip size="16" strokeWidth={1.5} />
			</button>
			<textarea
				bind:this={textarea}
				bind:value
				data-ready={mounted ? 'true' : 'false'}
				onkeydown={onKey}
				onpaste={onPaste}
				class="composer__textarea"
				{placeholder}
				rows="1"
				inputmode="text"
				enterkeyhint="send"
				autocomplete="off"
				autocapitalize="sentences"
				disabled={busy}
				aria-label="Message NewsCraft"
			></textarea>
			<button
				type="submit"
				class="composer__send"
				class:composer__send--ready={canSend}
				data-state={sendState}
				disabled={!canSend}
				aria-label="Send message"
			>
				<span class="composer__send__icon" aria-hidden="true">
					{#key sendState === 'working'}
						<span
							class="composer__send__glyph"
							in:scale={{ start: 0.5, duration: 180, easing: cubicOut }}
						>
							{#if sendState === 'working'}
								<LoaderCircle class="composer__send__spinner" size="14" strokeWidth={2} />
							{:else}
								<Send size="14" strokeWidth={2} />
							{/if}
						</span>
					{/key}
				</span>
				<span>Send</span>
			</button>
		</div>
	</div>
	<div class="composer__hint" class:composer__hint--interrupt={showInterruptHint}>
		{#if documentsProcessing}
			<span>Preparing PDF before send</span>
		{:else if documentsFailed}
			<span>Remove the failed PDF to send</span>
		{:else if showInterruptHint}
			<span><kbd>Enter</kbd> interrupts the current reply and sends</span>
		{:else}
			<span
				><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> for newline · <kbd>↑</kbd> to reuse last prompt</span
			>
		{/if}
	</div>
</form>

<style>
	.composer-wrap {
		position: relative;
	}
	.composer-wrap--drop::after {
		content: attr(data-drop-label);
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0;
		color: var(--cobalt-700);
		background: color-mix(in srgb, var(--cobalt-500) 8%, transparent);
		border: 1px dashed var(--cobalt-500);
		border-radius: var(--radius-2);
		pointer-events: none;
		z-index: 2;
		animation: nc-fade-in var(--dur-fast) var(--ease-out);
	}
	.composer__attachments {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 10px;
	}
	.composer__documents {
		display: grid;
		gap: 6px;
		margin-bottom: 10px;
	}
	.composer__document {
		display: grid;
		grid-template-columns: 30px minmax(0, 1fr) 28px;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 7px 8px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-2);
		background: var(--bg-surface);
		transition: border-color var(--dur-base) var(--ease-std);
	}
	.composer__document[data-state='ready'] .composer__document__icon {
		animation: nc-pop var(--dur-base) var(--ease-spring);
	}
	.composer__document--failed {
		border-color: color-mix(in srgb, var(--danger-fg, #b34040) 45%, var(--border-default));
	}
	.composer__document__icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		border-radius: var(--radius-1);
		background: var(--bg-raised);
		color: var(--accent-fg);
	}
	.composer__document--failed .composer__document__icon {
		color: var(--danger-fg, #b34040);
	}
	:global(.composer__document__spinner) {
		animation: composer-document-spin 900ms linear infinite;
	}
	.composer__document__body {
		min-width: 0;
		display: grid;
		gap: 2px;
	}
	.composer__document__name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 12px;
		font-weight: 600;
		color: var(--fg-1);
	}
	.composer__document__state {
		font-family: var(--font-mono);
		font-size: 9.5px;
		letter-spacing: 0;
		color: var(--fg-3);
	}
	.composer__document--failed .composer__document__state {
		color: var(--danger-fg, #b34040);
	}
	.composer__document__remove {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-1);
		background: transparent;
		color: var(--fg-3);
		cursor: pointer;
		transition:
			background var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-std);
	}
	@media (hover: hover) {
		.composer__document__remove:hover {
			border-color: var(--border-soft);
			background: var(--bg-raised);
			color: var(--fg-1);
		}
	}
	.composer__document__remove:active {
		transform: scale(0.92);
		background: var(--bg-raised);
	}
	.composer__document__remove:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}
	@keyframes composer-document-spin {
		to {
			transform: rotate(360deg);
		}
	}
	.composer__att {
		position: relative;
		width: 72px;
	}
	.composer__att__thumb {
		width: 72px;
		height: 72px;
		object-fit: cover;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-2);
		display: block;
		background: var(--bg-raised);
	}
	.composer__att__thumb--ready {
		animation: nc-fade-in var(--dur-base) var(--ease-out);
	}
	.composer__att__thumb--ph {
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-mono);
		font-size: 9.5px;
		letter-spacing: 0;
		color: var(--fg-3);
		text-align: center;
		padding: 4px;
	}
	.composer__att--error .composer__att__thumb {
		border-color: var(--danger-fg, #b34040);
	}
	.composer__att__remove {
		position: absolute;
		top: -6px;
		right: -6px;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 1px solid var(--border-default);
		background: var(--bg-surface);
		color: var(--fg-2);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		padding: 0;
		box-shadow: var(--shadow-1);
		transition:
			background var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-std);
	}
	/* The 18px badge keeps its look; the hit area grows to 44px for touch. */
	.composer__att__remove::before {
		content: '';
		position: absolute;
		inset: -13px;
	}
	@media (hover: hover) {
		.composer__att__remove:hover {
			color: var(--fg-1);
			background: var(--bg-raised);
			border-color: var(--border-strong);
		}
	}
	.composer__att__remove:active {
		transform: scale(0.9);
	}
	.composer__att__remove:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}
	.composer__att__meta {
		margin-top: 4px;
		font-family: var(--font-mono);
		font-size: 9.5px;
		letter-spacing: 0;
		color: var(--fg-3);
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.composer__error {
		margin-bottom: 8px;
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0;
		color: var(--danger-fg, #b34040);
	}
	.slash-menu {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(100% + 8px);
		z-index: 20;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-2);
		background: var(--bg-surface);
		box-shadow: var(--shadow-2);
		padding: 5px;
		max-height: 292px;
		overflow-y: auto;
		overscroll-behavior: contain;
		transform-origin: bottom center;
		animation: slash-menu-in var(--dur-fast) var(--ease-out);
	}
	@keyframes slash-menu-in {
		from {
			opacity: 0;
			transform: translateY(4px) scale(0.985);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	/* One highlight that glides between rows instead of each row repainting. */
	.slash-menu__indicator {
		position: absolute;
		top: 0;
		left: 5px;
		right: 5px;
		border-radius: var(--radius-1);
		background: var(--bg-raised);
		box-shadow: inset 2px 0 0 var(--accent);
		opacity: 0;
		pointer-events: none;
		will-change: transform;
	}
	.slash-menu__indicator--ready {
		opacity: 1;
		transition:
			transform var(--dur-fast) var(--ease-out),
			height var(--dur-fast) var(--ease-out);
	}
	.slash-menu__row {
		position: relative;
		width: 100%;
		border: 0;
		background: transparent;
		color: var(--fg-1);
		border-radius: var(--radius-1);
		padding: 8px 9px;
		text-align: left;
		cursor: pointer;
		display: grid;
		grid-template-columns: minmax(120px, 0.36fr) minmax(0, 1fr);
		gap: 10px;
		align-items: center;
	}
	.slash-menu__row:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}
	.slash-menu__row:active {
		background: color-mix(in srgb, var(--bg-raised) 60%, transparent);
	}
	.slash-menu__row--active .slash-menu__slash {
		color: var(--accent-fg);
	}
	.slash-menu__main {
		min-width: 0;
		display: flex;
		align-items: baseline;
		gap: 7px;
	}
	.slash-menu__slash {
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--fg-1);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.slash-menu__kind {
		font-family: var(--font-mono);
		font-size: 9px;
		color: var(--fg-3);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		white-space: nowrap;
	}
	.slash-menu__desc {
		min-width: 0;
		font-size: 12.5px;
		line-height: 1.35;
		color: var(--fg-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.slash-menu__hint {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 5px 9px 3px;
		font-family: var(--font-mono);
		font-size: 10px;
		color: var(--fg-4);
	}
	@media (max-width: 640px) {
		.slash-menu__row {
			grid-template-columns: 1fr;
			gap: 3px;
			min-height: 44px;
		}
		.composer__document__remove {
			width: 44px;
			height: 44px;
		}
		.composer__document {
			grid-template-columns: 30px minmax(0, 1fr) 44px;
		}
	}
	.composer__send__icon {
		display: inline-grid;
		place-items: center;
		width: 14px;
		height: 14px;
	}
	.composer__send__glyph {
		display: inline-grid;
		place-items: center;
		transition: transform var(--dur-fast) var(--ease-out);
	}
	:global(.composer__send__spinner) {
		animation: composer-document-spin 800ms linear infinite;
	}
	@media (hover: hover) {
		.composer__send:hover:not(:disabled) .composer__send__glyph {
			transform: translateX(2px);
		}
	}
	.composer__hint--interrupt {
		color: var(--accent-fg);
	}
</style>
