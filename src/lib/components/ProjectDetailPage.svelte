<script lang="ts">
 import { onMount, onDestroy } from 'svelte';
 let active = true; onDestroy(() => { active = false; });
 let ready = $state(false); onMount(() => { ready = true; });
 import { invalidateAll } from '$app/navigation';
 import Composer from '$lib/components/Composer.svelte';
 import ProjectEvidencePanel from '$lib/components/ProjectEvidencePanel.svelte';
 import ProjectFindingsPanel from '$lib/components/ProjectFindingsPanel.svelte';
 import type { EvidenceDocumentSummary } from '$lib/client/evidence';
 import type { ProjectFindingView, AnalysisRunView } from '$lib/components/project-findings';
 import { formatRelativeTime } from '$lib/utils/time';
 import '$lib/styles/projects.css';
 let { data }: { data: {
  project: { id: string; name: string };
  projectConversations: { id: string; title: string; updatedAt: number }[];
  evidenceEnabled: boolean;
  evidence: EvidenceDocumentSummary[];
  findings: ProjectFindingView[];
  latestRun: AnalysisRunView | null;
 } } = $props();
 let editing = $state(false); let name = $state(''); let busy = $state(false); let failure = $state('');
 let inspect = $state<{ documentId: string; page?: number; ordinals?: number[] } | null>(null);
 async function rename(event: SubmitEvent) {
  event.preventDefault(); if (busy) return; busy = true; failure = '';
  try {
   const response = await fetch(`/api/projects/${data.project.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
   if (!active) return;
   if (!response.ok) throw new Error();
   await invalidateAll(); if (active) editing = false;
  } catch { if (!active) return; failure = 'Could not rename folder. Try again.'; } finally { if (active) busy = false; }
 }
</script>
<svelte:head><title>{data.project.name} · NewsCraft</title></svelte:head>
<main class="projects-page">
 <a class="project-back" href="/projects">All folders</a>
 <header class="project-heading"><h1>{data.project.name}</h1><button disabled={!ready} onclick={() => { name = data.project.name; editing = true; }}>Rename folder</button></header>
 {#if editing}<form onsubmit={rename} class="project-form">
  <label for="rename-project">Folder name</label><div><input id="rename-project" bind:value={name} required maxlength="100" disabled={!ready || busy} /><button disabled={!ready || busy || !name.trim()}>{busy ? 'Saving…' : 'Save name'}</button><button type="button" disabled={!ready || busy} onclick={() => editing = false}>Cancel</button></div>
 </form>{/if}
 {#if failure}<p class="project-error" role="alert">{failure}</p>{/if}
 <section class="project-new" aria-label="New conversation in folder"><h2>New conversation</h2>
 <p class="project-scope">Chats in this folder can see its processed evidence. Chats outside it cannot.</p>
 {#key data.project.id}<Composer projectId={data.project.id} draftKey={`project:${data.project.id}`} placeholder={`Ask about ${data.project.name}…`} />{/key}
 </section>
 {#key data.project.id}
 <ProjectEvidencePanel projectId={data.project.id} enabled={data.evidenceEnabled} documents={data.evidence} bind:inspect />
 <ProjectFindingsPanel projectId={data.project.id} projectName={data.project.name} enabled={data.evidenceEnabled} documents={data.evidence} findings={data.findings} latestRun={data.latestRun} onInspect={(target) => inspect = target} />
 {/key}
 <h2>Conversations</h2>
 <p>Add existing chats using “Move to folder” in a chat’s menu, or drag a chat onto the folder in the sidebar.</p>
 {#if data.projectConversations.length}
 <ul class="project-list">{#each data.projectConversations as conversation, i (conversation.id)}
 <li style:--i={Math.min(i, 12)}><a href={`/c/${conversation.id}`}><strong>{conversation.title}</strong><span>{formatRelativeTime(conversation.updatedAt)}</span></a><a class="project-manage" href={`/c/${conversation.id}/project`}>Move or remove<span class="sr-only"> {conversation.title}</span></a></li>
 {/each}</ul>
 {:else}<p class="project-empty">No conversations in this folder yet. Start one above or move an existing chat here.</p>{/if}
</main>
