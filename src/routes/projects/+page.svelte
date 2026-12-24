<script lang="ts">
 import { onMount, onDestroy } from 'svelte';
 let active = true; onDestroy(() => { active = false; });
 let ready = $state(false); onMount(() => { ready = true; });
 import { goto } from '$app/navigation';
 import '$lib/styles/projects.css';
 let { data } = $props();
 let name = $state(''); let busy = $state(false); let failure = $state('');
 async function create(event: SubmitEvent) {
  event.preventDefault(); if (busy) return; busy = true; failure = '';
  try {
   const response = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
   if (!response.ok) throw new Error();
   const project = await response.json();
   if (!active) return;
   await goto(`/projects/${project.id}`, { invalidateAll: true });
  } catch { if (!active) return; failure = 'Could not create folder. Your name is still here; try again.'; }
  finally { if (active) busy = false; }
 }
</script>
<svelte:head><title>Folders · NewsCraft</title></svelte:head>
<main class="projects-page">
 <header class="projects-head"><h1>Folders</h1><p>Keep conversations about a topic together.</p></header>
 <form onsubmit={create} class="project-form">
  <label for="project-name">New folder name</label>
  <div><input id="project-name" bind:value={name} required maxlength="100" placeholder="e.g. City council budget" disabled={!ready || busy} /><button disabled={!ready || busy || !name.trim()}>{busy ? 'Creating…' : 'Create folder'}</button></div>
 </form>
 {#if failure}<p class="project-error" role="alert">{failure}</p>{/if}
 {#if data.projects.length}
 <ul class="project-list">{#each data.projects as project, i (project.id)}
  <li style:--i={Math.min(i, 12)}><a href={`/projects/${project.id}`}><strong>{project.name}</strong><span>{project.conversationCount} conversation{project.conversationCount === 1 ? '' : 's'}</span></a></li>
 {/each}</ul>
 {:else}<p class="project-empty">No folders yet. Create one, then add existing chats or start a new conversation.</p>{/if}
</main>
