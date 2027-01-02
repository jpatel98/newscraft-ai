import type { LayoutServerLoad } from './$types';
import { listConversations } from '$lib/server/db/conversations';
import { listConversationProjectIds, listProjects } from '$lib/server/db/projects';
import { CONVERSATIONS_DEPENDENCY } from '$lib/utils/load-dependencies';
import { measureRequest } from '$lib/server/request-timing';

// Phones get the sidebar as a closed drawer; desktop keeps it open beside the
// page unless the person closed it (remembered in a cookie). The user agent is
// only a first-paint hint: the client corrects it from the real viewport width.
const PHONE_UA = /Mobi|Android|iPhone|iPod/i;

export const load: LayoutServerLoad = async ({ locals, depends, cookies, request }) => {
	if (!locals.user) return { user: null, conversations: [], folders: [], isMarketingHost: locals.isMarketingHost };
	const railClosed = cookies?.get('nc_rail') === 'closed';
	const likelyPhone = PHONE_UA.test(request?.headers.get('user-agent') ?? '');
	depends(CONVERSATIONS_DEPENDENCY);
	depends('app:projects');
	const accountId = locals.user.id;
	const [conversations, folders, folderIds] = await Promise.all([
		measureRequest(locals, 'sidebar', () => listConversations(accountId, 50)),
		listProjects(accountId),
		listConversationProjectIds(accountId)
	]);
	return {
		user: locals.user,
		isMarketingHost: locals.isMarketingHost,
		railClosed,
		likelyPhone,
		folders: folders.map((f) => ({ id: f.id, name: f.name, count: f.conversationCount })),
		conversations: conversations.map((c) => ({
			id: c.id,
			title: c.title || '(untitled)',
			updatedAt: c.updatedAt,
			pinned: c.pinned,
			systemPrompt: c.systemPrompt,
			folderId: folderIds.get(c.id) ?? null
		}))
	};
};
