export function normalizeWatchUrl(value: unknown): string;
export function normalizeSearchUrl(value: unknown, siteUrl: string): string | undefined;
export function watchDestination(site: { url: string; searchUrl?: string }, title: string, directUrl?: string): string;
