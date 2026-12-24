import { createHash } from 'node:crypto';
import { sql } from '$lib/server/db';

export interface RateLimitResult {
	allowed: boolean;
	retryAfterMs: number;
	remaining: number;
}

interface Bucket {
	resetAt: number;
	count: number;
}

export interface RateLimitOptions {
	limit: number;
	windowMs: number;
	now?: number;
}

const SWEEP_CHANCE = 0.02;
const buckets = new Map<string, Bucket>();

function result(bucket: Bucket, limit: number, now: number): RateLimitResult {
	const allowed = bucket.count <= limit;
	return {
		allowed,
		retryAfterMs: allowed ? 0 : Math.max(0, bucket.resetAt - now),
		remaining: Math.max(0, limit - bucket.count)
	};
}

/** This instance's own count. On its own it is not a limit in production. */
export function checkLocalRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
	const now = options.now ?? Date.now();
	const existing = buckets.get(key);
	const bucket = existing && existing.resetAt > now ? existing : { resetAt: now + options.windowMs, count: 0 };
	bucket.count += 1;
	buckets.set(key, bucket);
	return result(bucket, options.limit, now);
}

/**
 * Counts one request against a limit shared by every app instance. If the
 * shared counter cannot be reached, this instance's own count decides, so a
 * database hiccup or a missing table never locks people out.
 */
export async function checkRateLimit(key: string, options: RateLimitOptions): Promise<RateLimitResult> {
	const now = options.now ?? Date.now();
	const local = checkLocalRateLimit(key, { ...options, now });
	if (!local.allowed) return local;
	const storedKey = createHash('sha256').update(key).digest('base64url');
	try {
		const [row] = await sql<Array<{ count: number; reset_at: string | number }>>`
			INSERT INTO rate_limits (key, count, reset_at)
			VALUES (${storedKey}, 1, ${now + options.windowMs})
			ON CONFLICT (key) DO UPDATE SET
				count = CASE WHEN rate_limits.reset_at <= ${now} THEN 1 ELSE rate_limits.count + 1 END,
				reset_at = CASE WHEN rate_limits.reset_at <= ${now} THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
			RETURNING count, reset_at`;
		if (Math.random() < SWEEP_CHANCE) await sql`DELETE FROM rate_limits WHERE reset_at <= ${now}`;
		// Keep the shared numbers so a later local refusal gives the right wait.
		const shared = { count: Number(row.count), resetAt: Number(row.reset_at) };
		buckets.set(key, shared);
		return result(shared, options.limit, now);
	} catch (cause) {
		console.warn('[newscraft] shared rate limit unavailable', { code: (cause as { code?: unknown })?.code ?? 'unknown' });
		return local;
	}
}

export function resetRateLimitsForTests(): void {
	buckets.clear();
}
