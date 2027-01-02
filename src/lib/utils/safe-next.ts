/** A same-site path to go to after signing in; anything else becomes '/'. */
export function safeNextPath(next: unknown): string {
	const value = typeof next === 'string' ? next : '';
	return value.startsWith('/') && !/^\/[/\\]/.test(value) && !/[\u0000-\u0020\u007f\\]/u.test(value) ? value : '/';
}
