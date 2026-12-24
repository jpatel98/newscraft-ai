import { env } from '$env/dynamic/private';

const SEND_TIMEOUT_MS = 10_000;

/** Email is optional. Without both values the app says so instead of pretending to send. */
export function emailConfigured(): boolean {
	return Boolean(env.RESEND_API_KEY && env.NEWSCRAFT_EMAIL_FROM);
}

export async function sendEmail(input: { to: string; subject: string; text: string }): Promise<void> {
	if (!emailConfigured()) throw new Error('Email is not configured');
	const response = await fetch('https://api.resend.com/emails', {
		method: 'POST',
		headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
		body: JSON.stringify({ from: env.NEWSCRAFT_EMAIL_FROM, to: [input.to], subject: input.subject, text: input.text }),
		signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
	});
	if (!response.ok) throw new Error(`Email provider returned ${response.status}`);
}
