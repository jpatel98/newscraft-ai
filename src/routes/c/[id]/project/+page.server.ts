import { error, redirect } from '@sveltejs/kit';
import { getConversation } from '$lib/server/db/conversations';
import { getConversationProject, listProjects } from '$lib/server/db/projects';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ locals, params }) => {
 if (!locals.user) throw redirect(303, '/login');
 const accountId = locals.user.id;
 // Independent account-scoped reads: one round trip of latency instead of three.
 const [conversation, membership, projects] = await Promise.all([
  getConversation(accountId, params.id),
  getConversationProject(accountId, params.id),
  listProjects(accountId)
 ]);
 if (!conversation) throw error(404, 'Conversation not found');
 return { conversation, membership: membership ?? null, projects };
};
