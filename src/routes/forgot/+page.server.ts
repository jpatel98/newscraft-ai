import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { authBackend } from '$lib/server/auth/backend';
import { isValidEmail, normalizeEmail } from '$lib/server/auth/account-input';
import { emailConfigured, sendEmail } from '$lib/server/email';
import { checkRateLimit } from '$lib/server/rate-limit';

const HOUR_MS = 60 * 60 * 1000;

export const load: PageServerLoad = async () => ({ available: emailConfigured() });

export const actions: Actions = {
	default: async ({ request, getClientAddress, url }) => {
		const email = normalizeEmail(String((await request.formData()).get('email') ?? ''));
		if (!emailConfigured()) return fail(503, { email, error: 'Password reset by email is not set up yet.' });
		if (!isValidEmail(email)) return fail(400, { email, error: 'Enter a valid email address.' });
		const byAddress = await checkRateLimit(`reset-ip:${getClientAddress()}`, { limit: 20, windowMs: HOUR_MS });
		if (!byAddress.allowed) return fail(429, { email, error: 'Too many reset requests. Try again later.' });
		// A finished request reads the same whether or not the account exists.
		const byEmail = await checkRateLimit(`reset-email:${email}`, { limit: 3, windowMs: HOUR_MS });
		if (byEmail.allowed) {
			try {
				const token = await (await authBackend()).startPasswordReset(email);
				if (token) {
					await sendEmail({
						to: email,
						subject: 'Reset your NewsCraft password',
						text: `Open this link to choose a new password. It works once and expires in 1 hour.\n\n${url.origin}/account-setup/${token}\n\nIf you did not ask for this, ignore this email. Your password has not changed.`
					});
				}
			} catch (cause) {
				console.error('[newscraft] password reset email failed', cause instanceof Error ? cause.message.slice(0, 120) : 'unknown');
				return fail(503, { email, error: 'The reset email could not be sent. Try again in a few minutes.' });
			}
		}
		return { sent: true, email };
	}
};
