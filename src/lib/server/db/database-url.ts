type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Make a provider connection string safe for postgres.js.
 *
 * postgres.js forwards query parameters it does not know to the server as
 * startup settings, so Neon's `channel_binding=require` makes every connection
 * fail. Neon also hands out `sslmode=require`, which postgres.js treats as
 * "encrypt but do not check the certificate"; its hosts have public
 * certificates, so ask for full verification instead.
 */
export function normalizeDatabaseUrl(value: string): string {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return value;
	}
	const isNeon = url.hostname.endsWith('.neon.tech');
	if (!isNeon && !url.searchParams.has('channel_binding')) return value;
	url.searchParams.delete('channel_binding');
	if (isNeon) url.searchParams.set('sslmode', 'verify-full');
	return url.toString();
}

/** The database the app serves requests from. DATABASE_URL always wins over the Vercel Neon integration. */
export function resolveDatabaseUrl(env: Environment): string | undefined {
	const value = env.DATABASE_URL || env.NEON_DATABASE_URL;
	return value ? normalizeDatabaseUrl(value) : undefined;
}

/** Migrations hold a transaction-long lock, so prefer Neon's direct (unpooled) endpoint. */
export function resolveMigrationDatabaseUrl(env: Environment): string | undefined {
	const value =
		env.NEWSCRAFT_TEST_DATABASE_URL ||
		env.DATABASE_URL ||
		env.NEON_DATABASE_URL_UNPOOLED ||
		env.NEON_DATABASE_URL;
	return value ? normalizeDatabaseUrl(value) : undefined;
}
