/** Shared browser/desktop boundary: bookmarks are web addresses, never executable protocols. */
export function normalizeWatchUrl(value) {
  if (typeof value !== 'string') throw new Error('Enter a website address.');
  const input = value.trim();
  if (!input || input.length > 2048) throw new Error('Enter an address of at most 2,048 characters.');
  if (/[\u0000-\u0020\u007f\\\u202a-\u202e\u2066-\u2069]/u.test(input) || input.startsWith('/'))
    throw new Error('Enter a website address without spaces, hidden characters, or backslashes.');
  let address = input;
  if (!/^https?:\/\//i.test(address)) {
    const hostWithPort = /^(?:localhost|[a-z\d.-]+):\d+(?:[/?#]|$)/i.test(address);
    if (/^[a-z][a-z\d+.-]*:/i.test(address) && !hostWithPort)
      throw new Error('Watch sites must use https:// or http://.');
    address = `https://${address}`;
  }
  let parsed;
  try { parsed = new URL(address); } catch { throw new Error('That website address is not valid.'); }
  if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password)
    throw new Error('Use an HTTP or HTTPS address without a username or password.');
  if (parsed.href.length > 2048) throw new Error('The normalized address is too long.');
  return parsed.href;
}

/** The title is substituted only in the path, query, or fragment of the saved site's origin. */
export function normalizeSearchUrl(value, siteUrl) {
  if (typeof value !== 'string') throw new Error('Enter a search address.');
  const input = value.trim();
  if (!input) return undefined;
  const marker = '__whats_next_search_value__';
  if (input.split('{title}').length !== 2 || input.includes(marker) || /[{}]/.test(input.replace('{title}', '')))
    throw new Error('Use {title} exactly once where the show name belongs.');
  const base = new URL(normalizeWatchUrl(siteUrl));
  const probe = new URL(normalizeWatchUrl(input.replace('{title}', marker)));
  const second = new URL(normalizeWatchUrl(input.replace('{title}', 'different-title')));
  if (probe.origin !== base.origin || second.origin !== base.origin)
    throw new Error('The search address must stay on the same site. Put {title} after the domain name.');
  return probe.href.replace(marker, '{title}');
}

export function watchDestination(site, title, directUrl) {
  if (directUrl) return normalizeWatchUrl(directUrl);
  const template = site.searchUrl && normalizeSearchUrl(site.searchUrl, site.url);
  if (!template) return normalizeWatchUrl(site.url);
  // encodeURIComponent also prevents a show name from injecting URL separators or parameters.
  return normalizeWatchUrl(template.replace('{title}', encodeURIComponent(title).replace(/[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)));
}
