<script lang="ts">
 import { onDestroy } from 'svelte';
 import { invalidate } from '$app/navigation';
 import { deleteProjectEvidence, evidenceKindForFile, uploadProjectEvidence, EvidenceClientError, type EvidenceDocumentSummary } from '$lib/client/evidence';
 import { formatRelativeTime } from '$lib/utils/time';
 import { InspectorRequests, type InspectorTarget } from './evidence-inspector';

 let { projectId, enabled, documents, inspect = $bindable(null) }: {
  projectId: string;
  enabled: boolean;
  documents: EvidenceDocumentSummary[];
  inspect: InspectorTarget | null;
 } = $props();

 const inspectorRequests = new InspectorRequests();
 let active = true; onDestroy(() => { active = false; inspectorRequests.cancel(); });
 let uploads = $state<Array<{ key: string; name: string; state: 'uploading' | 'processing' | 'failed'; error?: string }>>([]);
 let failure = $state('');
 let removing = $state<string | null>(null);
 let input = $state<HTMLInputElement | null>(null);
 let inspector = $state<{ title: string; kind: 'pdf' | 'csv'; loading: boolean; error: string;
  page?: { pageNumber: number; pageCount: number; text: string };
  rows?: { columns: Array<{ id: string; name: string; inferredType: string }>; rowCount: number; offset: number; rows: Array<{ ordinal: number; sourceLine: number; cells: string[] }> };
 } | null>(null);

 const ready = $derived(documents.filter((document) => document.state === 'ready'));
 const totalBytes = $derived(documents.reduce((sum, document) => sum + document.sizeBytes, 0));

 async function onFiles(event: Event) {
  const target = event.currentTarget as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = '';
  failure = '';
  for (const file of files) {
   if (!evidenceKindForFile(file)) { failure = `${file.name}: only PDF and CSV files are supported.`; continue; }
   const key = `${file.name}:${file.size}:${Date.now()}:${Math.random()}`;
   uploads = [...uploads, { key, name: file.name, state: 'uploading' }];
   try {
    await uploadProjectEvidence(projectId, file, {
     onProcessing: () => { uploads = uploads.map((upload) => upload.key === key ? { ...upload, state: 'processing' } : upload); }
    });
    if (!active) return;
    uploads = uploads.filter((upload) => upload.key !== key);
    await invalidate('app:evidence');
   } catch (cause) {
    if (!active) return;
    const message = cause instanceof EvidenceClientError ? cause.message : "Couldn't add that file.";
    uploads = uploads.map((upload) => upload.key === key ? { ...upload, state: 'failed', error: message } : upload);
    await invalidate('app:evidence');
   }
  }
 }

 async function remove(document: EvidenceDocumentSummary) {
  if (!confirm(`Remove ${document.name} from this folder? Leads that cite it will be marked “source withdrawn”.`)) return;
  if (inspect?.documentId === document.id) closeInspector();
  removing = document.id; failure = '';
  try {
   await deleteProjectEvidence(projectId, document.id);
   if (!active) return;
   if (inspect?.documentId === document.id) closeInspector();
   await invalidate('app:evidence');
  } catch (cause) {
   if (!active) return;
   failure = cause instanceof EvidenceClientError ? cause.message : "Couldn't remove that file.";
  } finally { if (active) removing = null; }
 }

 function closeInspector() {
  inspectorRequests.cancel();
  inspector = null;
  inspect = null;
 }

 async function loadInspector(target: InspectorTarget | null, offset = 0) {
  if (!target) return;
  const document = documents.find((item) => item.id === target.documentId);
  if (!document || document.state !== 'ready' || removing === document.id) { closeInspector(); return; }
  const request = inspectorRequests.begin(projectId, target);
  const isCurrent = () => active && request.isCurrent(projectId, inspect) && documents.some((item) => item.id === target.documentId && item.state === 'ready');
  inspector = { title: document.name, kind: document.kind, loading: true, error: '' };
  try {
   if (document.kind === 'pdf') {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/evidence/${encodeURIComponent(document.id)}?page=${target.page ?? 1}`, { headers: { accept: 'application/json' }, signal: request.signal });
    if (!response.ok) throw new Error();
    const body = await response.json() as { page: { pageNumber: number; pageCount: number; text: string } };
    if (!isCurrent()) return;
    inspector = { title: document.name, kind: 'pdf', loading: false, error: '', page: body.page };
   } else {
    const query = target.ordinals?.length ? `rows=1&ordinals=${target.ordinals.join(',')}` : `rows=1&offset=${offset}&limit=25`;
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/evidence/${encodeURIComponent(document.id)}?${query}`, { headers: { accept: 'application/json' }, signal: request.signal });
    if (!response.ok) throw new Error();
    const body = await response.json() as { rows: { columns: Array<{ id: string; name: string; inferredType: string }>; rowCount: number; rows: Array<{ ordinal: number; sourceLine: number; cells: string[] }> } };
    if (!isCurrent()) return;
    inspector = { title: document.name, kind: 'csv', loading: false, error: '', rows: { ...body.rows, offset } };
   }
  } catch {
   if (!isCurrent()) return;
   inspector = { title: document.name, kind: document.kind, loading: false, error: "Couldn't load that part of the file." };
  }
 }

 $effect(() => {
  projectId;
  if (inspect) void loadInspector(inspect);
  else { inspectorRequests.cancel(); inspector = null; }
  return () => inspectorRequests.cancel();
 });

 function changePage(delta: number) {
  const target = inspect;
  const page = inspector?.page;
  if (!target || !page || inspector?.loading) return;
  inspect = { documentId: target.documentId, page: page.pageNumber + delta };
 }

 function changeRows(delta: number) {
  const target = inspect;
  const rows = inspector?.rows;
  if (!target || !rows || inspector?.loading) return;
  void loadInspector(target, Math.max(0, rows.offset + delta));
 }

 function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
 }
 const stateLabel: Record<string, string> = { uploading: 'Uploading', processing: 'Checking and extracting', ready: 'Ready', failed: 'Failed', deleting: 'Removal pending cleanup (retry Remove)' };
</script>

<section class="evidence" aria-labelledby="evidence-heading">
 <h2 id="evidence-heading">Evidence</h2>
 <p class="project-scope">Files added here are stored privately in NewsCraft’s cloud and processed by NewsCraft. Analysis below runs without any AI provider. When you ask a question in a chat inside this folder, selected excerpts of this evidence are sent to the configured AI model with your question. Nothing is published or shared without your action.</p>
 {#if !enabled}
  <p class="project-empty">Evidence is not enabled on this deployment yet.</p>
 {:else}
  <div class="evidence-toolbar">
   <input bind:this={input} type="file" accept=".pdf,.csv,application/pdf,text/csv" multiple hidden onchange={onFiles} />
   <button type="button" onclick={() => input?.click()}>Add PDF or CSV</button>
   <span class="evidence-meta">{documents.length} file{documents.length === 1 ? '' : 's'} · {formatBytes(totalBytes)} · {ready.length} ready</span>
  </div>
  {#if failure}<p role="alert">{failure}</p>{/if}
  {#if uploads.length}
   <ul class="evidence-list" aria-label="Uploads in progress">
    {#each uploads as upload (upload.key)}
     <li class="evidence-row"><strong>{upload.name}</strong>
      <span class="evidence-state evidence-state-{upload.state}">{upload.state === 'failed' ? upload.error : stateLabel[upload.state]}</span>
      {#if upload.state === 'failed'}<button type="button" class="evidence-link" onclick={() => uploads = uploads.filter((item) => item.key !== upload.key)}>Dismiss</button>{/if}
     </li>
    {/each}
   </ul>
  {/if}
  {#if documents.length}
   <ul class="evidence-list">
    {#each documents as document (document.id)}
     <li class="evidence-row">
      <div class="evidence-name"><strong>{document.name}</strong>
       <span class="evidence-meta">{document.kind.toUpperCase()} · {formatBytes(document.sizeBytes)}
        {#if document.state === 'ready' && document.kind === 'pdf'} · {document.pageCount} page{document.pageCount === 1 ? '' : 's'}{/if}
        {#if document.state === 'ready' && document.kind === 'csv'} · {document.rowCount?.toLocaleString('en-US')} rows × {document.columnCount} columns{/if}
        · added {formatRelativeTime(document.createdAt)}</span>
       {#if document.sha256}<span class="evidence-hash" title="SHA-256 of the sealed bytes">sha256 {document.sha256.slice(0, 12)}…</span>{/if}
      </div>
      <span class="evidence-state evidence-state-{document.state}">{document.state === 'failed' ? (document.error || 'Failed') : stateLabel[document.state]}</span>
      <div class="evidence-actions">
       {#if document.state === 'ready'}
        <button type="button" class="evidence-link" onclick={() => inspect = { documentId: document.id, page: 1 }}>Inspect</button>
        <a class="evidence-link" href={`/api/projects/${encodeURIComponent(projectId)}/evidence/${encodeURIComponent(document.id)}/download`} target="_blank" rel="noopener noreferrer">Download original</a>
       {/if}
       <button type="button" class="evidence-link evidence-danger" disabled={removing === document.id} onclick={() => remove(document)}>{removing === document.id ? 'Removing…' : 'Remove'}</button>
      </div>
     </li>
    {/each}
   </ul>
  {:else if !uploads.length}
   <p class="project-empty">No evidence yet. Add procurement spreadsheets, filings or reports as CSV or PDF. Scanned PDFs without a text layer are not supported yet.</p>
  {/if}
  {#if inspector}
   <div class="evidence-inspector" role="region" aria-label="Source inspector">
    <div class="evidence-inspector-head"><strong>{inspector.title}</strong>
     {#if inspector.page}<span class="evidence-meta">page {inspector.page.pageNumber} of {inspector.page.pageCount}</span>{/if}
     {#if inspector.rows}<span class="evidence-meta">{inspector.rows.rowCount.toLocaleString('en-US')} rows</span>{/if}
     <button type="button" class="evidence-link" onclick={closeInspector}>Close</button>
    </div>
    {#if inspector.loading}
     <div class="evidence-skeleton" role="status">
      <span class="evidence-skeleton__label">Loading…</span>
      <span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span>
     </div>
    {:else if inspector.error}<p role="alert">{inspector.error}</p>
    {:else if inspector.page}
     <div class="evidence-pager">
      <button type="button" disabled={inspector.page.pageNumber <= 1} onclick={() => changePage(-1)}>Previous page</button>
      <button type="button" disabled={inspector.page.pageNumber >= inspector.page.pageCount} onclick={() => changePage(1)}>Next page</button>
     </div>
     <pre class="evidence-page">{inspector.page.text || '(no extractable text on this page)'}</pre>
    {:else if inspector.rows}
     <div class="evidence-table-wrap"><table class="evidence-table">
      <thead><tr><th scope="col">Row</th>{#each inspector.rows.columns as column (column.id)}<th scope="col">{column.name}<span class="evidence-meta"> {column.inferredType}</span></th>{/each}</tr></thead>
      <tbody>{#each inspector.rows.rows as row (row.ordinal)}<tr><th scope="row">{row.ordinal}</th>{#each row.cells as cell, index (index)}<td>{cell}</td>{/each}</tr>{/each}</tbody>
     </table></div>
     {#if !inspect?.ordinals?.length}
      <div class="evidence-pager">
       <button type="button" disabled={inspector.rows.offset <= 0} onclick={() => changeRows(-25)}>Previous rows</button>
       <button type="button" disabled={inspector.rows.offset + 25 >= inspector.rows.rowCount} onclick={() => changeRows(25)}>Next rows</button>
      </div>
     {:else}
      <button type="button" class="evidence-link" onclick={() => { if (inspect) inspect = { documentId: inspect.documentId }; }}>Show all rows</button>
     {/if}
    {/if}
   </div>
  {/if}
 {/if}
</section>

<style>
 /* Motion and feedback only; layout and colour live in projects.css. */
 .evidence-row { animation: nc-rise var(--dur-base) var(--ease-out) both; transition: background-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
 @media (hover: hover) { .evidence-row:hover { background: color-mix(in srgb, var(--bg-raised) 70%, transparent); box-shadow: inset 3px 0 0 var(--ink-900); } }
 .evidence-state { transition: color var(--dur-base) var(--ease-out); }
 .evidence-state-uploading::before,
 .evidence-state-processing::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: var(--radius-0);
  background: var(--accent);
  vertical-align: middle;
  animation: nc-pulse-dot 1s var(--ease-std) infinite;
 }
 .evidence-inspector { animation: nc-rise var(--dur-base) var(--ease-out) both; }
 .evidence-page, .evidence-table-wrap { animation: nc-fade-in var(--dur-base) var(--ease-out) both; }
 .evidence-toolbar button, .evidence-pager button, .evidence-link { transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-instant) var(--ease-out), color var(--dur-fast) var(--ease-out); }
 .evidence-toolbar button:active:not(:disabled), .evidence-pager button:active:not(:disabled), .evidence-link:active { transform: scale(0.97); }
 .evidence-toolbar button:focus-visible, .evidence-pager button:focus-visible, .evidence-link:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
 .evidence-skeleton { display: grid; gap: 10px; margin: 12px 0; }
 .evidence-skeleton span:not(.evidence-skeleton__label) {
  display: block;
  height: 10px;
  border-radius: var(--radius-0);
  background: linear-gradient(90deg, var(--bg-raised) 0%, var(--bg-sunken) 50%, var(--bg-raised) 100%);
  background-size: 200% 100%;
  animation: nc-shimmer 1.4s linear infinite;
 }
 .evidence-skeleton span:nth-child(3) { width: 90%; }
 .evidence-skeleton span:nth-child(4) { width: 64%; }
 .evidence-skeleton__label { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
 @media (max-width: 760px) {
  .evidence-pager button, .evidence-toolbar button { min-height: 44px; }
  .evidence-link { min-height: 44px; display: inline-flex; align-items: center; }
 }
</style>
