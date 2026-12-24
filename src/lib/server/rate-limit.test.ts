import { describe, expect, it, beforeEach, vi } from 'vitest';
const sql = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db', () => ({ sql }));
import { checkLocalRateLimit, checkRateLimit, resetRateLimitsForTests } from './rate-limit';

beforeEach(() => {
	resetRateLimitsForTests();
	sql.mockReset();
	vi.spyOn(Math, 'random').mockReturnValue(0.5);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('per-instance counts', () => {
	it('allows requests within a window and blocks after the limit', () => {
		expect(checkLocalRateLimit('chat:user', { limit: 2, windowMs: 1000, now: 100 }).allowed).toBe(true);
		expect(checkLocalRateLimit('chat:user', { limit: 2, windowMs: 1000, now: 200 }).allowed).toBe(true);
		expect(checkLocalRateLimit('chat:user', { limit: 2, windowMs: 1000, now: 300 })).toMatchObject({ allowed: false, retryAfterMs: 800 });
	});

	it('resets after the window expires', () => {
		checkLocalRateLimit('login:ip', { limit: 1, windowMs: 1000, now: 100 });
		expect(checkLocalRateLimit('login:ip', { limit: 1, windowMs: 1000, now: 1200 }).allowed).toBe(true);
	});
});

describe('shared counts', () => {
	it('blocks when other instances have used up the limit', async () => {
		sql.mockResolvedValue([{ count: 3, reset_at: '900' }]);
		expect(await checkRateLimit('chat:user', { limit: 2, windowMs: 1000, now: 100 })).toEqual({ allowed: false, retryAfterMs: 800, remaining: 0 });
	});

	it('never sends the raw key, which can hold an email or IP address', async () => {
		sql.mockResolvedValue([{ count: 1, reset_at: '900' }]);
		await checkRateLimit('reset:person@example.test', { limit: 2, windowMs: 1000, now: 100 });
		expect(JSON.stringify(sql.mock.calls)).not.toContain('person@example.test');
	});

	it('falls back to this instance when the shared counter is unavailable', async () => {
		sql.mockRejectedValue(Object.assign(new Error('missing'), { code: '42P01' }));
		expect((await checkRateLimit('chat:user', { limit: 1, windowMs: 1000, now: 100 })).allowed).toBe(true);
		expect((await checkRateLimit('chat:user', { limit: 1, windowMs: 1000, now: 200 })).allowed).toBe(false);
	});
});
