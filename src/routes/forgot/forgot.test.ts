import { beforeEach, describe, expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ startPasswordReset: vi.fn() }));
const email = vi.hoisted(() => ({ emailConfigured: vi.fn(), sendEmail: vi.fn() }));
const rate = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));
vi.mock('$lib/server/auth/backend', () => ({ authBackend: async () => auth }));
vi.mock('$lib/server/email', () => email);
vi.mock('$lib/server/rate-limit', () => rate);
import { actions } from './+page.server';
const submit = (address: string) => actions.default({
	request: new Request('https://app.example/forgot', { method: 'POST', body: new URLSearchParams({ email: address }) }),
	url: new URL('https://app.example/forgot'), getClientAddress: () => '127.0.0.1'
} as any);

describe('forgotten password', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		email.emailConfigured.mockReturnValue(true);
		rate.checkRateLimit.mockResolvedValue({ allowed: true });
		auth.startPasswordReset.mockResolvedValue('one-time-token');
	});
	it('emails a one-time link to the account address', async () => {
		expect(await submit('Reporter@Example.com')).toEqual({ sent: true, email: 'reporter@example.com' });
		expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'reporter@example.com', text: expect.stringContaining('https://app.example/account-setup/one-time-token') }));
	});
	it('answers the same for an unknown address and sends nothing', async () => {
		auth.startPasswordReset.mockResolvedValue(null);
		expect(await submit('nobody@example.com')).toEqual({ sent: true, email: 'nobody@example.com' });
		expect(email.sendEmail).not.toHaveBeenCalled();
	});
	it('does not flood one inbox', async () => {
		rate.checkRateLimit.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false });
		expect(await submit('reporter@example.com')).toMatchObject({ sent: true });
		expect(auth.startPasswordReset).not.toHaveBeenCalled();
	});
	it('says so when email is not set up or fails', async () => {
		email.sendEmail.mockRejectedValue(new Error('Email provider returned 500'));
		expect(await submit('reporter@example.com')).toMatchObject({ status: 503 });
		email.emailConfigured.mockReturnValue(false);
		expect(await submit('reporter@example.com')).toMatchObject({ status: 503, data: { error: expect.stringContaining('not set up') } });
	});
});
