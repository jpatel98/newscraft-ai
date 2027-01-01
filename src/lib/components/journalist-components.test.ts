import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(name: string): string {
	return readFileSync(new URL(name, import.meta.url), 'utf8');
}

describe('journalist trust components', () => {
	it('renders resolved numeric markers as labelled native buttons', () => {
		const markdown = source('./Markdown.svelte');
		expect(markdown).not.toContain('DOMPurify');
		expect(markdown).toContain("button.className = 'md-citation';");
		expect(markdown).toContain("button.setAttribute('aria-label', `Citation ${number}: ${records[0].title}`)");
		expect(markdown).toContain("parent.closest('a, button, code, pre, script, style, textarea')");
		expect(markdown).toContain("records.length !== 1");
		expect(markdown).toContain('!isInspectableCitationRecord(records[0])');
	});

	it('provides a modal evidence preview with focus restoration and mobile bottom-sheet layout', () => {
		const preview = source('./EvidencePreview.svelte');
		expect(preview).toContain('role="dialog"');
		expect(preview).toContain('aria-modal="true"');
		expect(preview).toContain("event.key === 'Escape'");
		expect(preview).toContain('target?.focus()');
		expect(preview).toContain('@media (max-width: 640px)');
		expect(preview).toContain('place-items: end stretch');
		expect(preview).toContain("citation.supportingExcerpt || 'No supporting excerpt is available.'");
		expect(preview).toContain('{publicationDateLabel(citation.publicationDate)}');
		expect(preview).toContain('{citationSourceTypeLabel(citation.sourceType)}');
		expect(preview).toContain('href={citation.url}');
		expect(preview).toContain('href={citation.retrieval.archivedUrl}');
	});

	it('shows a source row under every answer and counts the same sources in the footer', () => {
		const thread = source('./Thread.svelte');
		const disclosure = source('./SourceDisclosure.svelte');
		const markdown = source('./Markdown.svelte');
		expect(thread).toContain('parseToolMetadata(message.toolCalls).citations');
		expect(thread).toContain('activeAssistant ? chat.citations : []');
		expect(thread).toContain('<SourceDisclosure sources={answerSources} />');
		expect(thread).toContain("latestReadySources.length === 0 ? 'No sources'");
		expect(thread).toContain("`${latestReadySources.length} source${latestReadySources.length === 1 ? '' : 's'}`");
		expect(disclosure).toContain('{#if sources.length > 0}');
		expect(disclosure).toContain('{shortSourceDateLabel(source.publicationDate)}');
		expect(markdown).toContain('outletLabel(records[0].domain)');
		expect(markdown).not.toContain('View evidence for citation');
	});

	it('dispatches each Use answer choice through the visible-turn integration callback', () => {
		const actions = source('./AnswerActions.svelte');
		expect(actions).toContain('Promise.resolve(onSelect(action))');
		expect(actions).toContain('role="menu"');
		expect(actions).toContain('role="menuitem"');
	});

	it('exposes per-answer Markdown export without changing transcript export', () => {
		const thread = source('./Thread.svelte');
		expect(thread).toContain('answerExportUrl(conversationId, m.id)');
		expect(thread).toContain('onExportAnswer?.(m.id, exportUrl)');
		expect(thread).toContain('aria-label="Export answer as Markdown"');
	});

	it('keeps latest-answer actions visible and opens a streamed newsroom artifact', () => {
		const thread = source('./Thread.svelte');
		const artifact = source('./NewsroomArtifactPane.svelte');
		expect(thread).toContain('data-testid="answer-utility-bar"');
		expect(thread).toContain('latestPrimaryCount');
		expect(artifact).toContain('data-testid="newsroom-artifact-pane"');
		expect(artifact).toContain('<Markdown');
		expect(artifact).toContain('onSelect(option.action, draft.sourceMessageId)');
		expect(artifact).toContain('downloadArtifact');
	});

	it('renders saved markdown artifacts as formatted markdown, not raw text', () => {
		const canvas = source('./ArtifactCanvas.svelte');
		expect(canvas).toContain('<Markdown content={spec.markdown} />');
		expect(canvas).not.toContain('<pre class="markdown-preview">');
	});

	it('does not cancel a durable run when a focused control consumes Escape', () => {
		const shortcuts = source('./KeyboardShortcuts.svelte');
		const composer = source('./Composer.svelte');
		expect(shortcuts).toContain('if (e.defaultPrevented) return;');
		expect(composer).toContain("e.key === 'Escape' && document.activeElement === textarea");
		expect(composer).toContain('e.preventDefault();');
		expect(composer).toContain('e.stopPropagation();');
	});

	it('explains a failed run next to the Retry button without raw technical text', () => {
		const thread = source('./Thread.svelte');
		expect(thread).toContain('durableFailureReason(m.durableError)');
		expect(thread).toContain('data-testid="run-failure-reason"');
		expect(thread).toContain('onRetryPersisted?.()');
	});
});
