'use strict';

const path = require('node:path');

const APP_URL = 'whatsnext://app/';
const SOURCE_HOSTS = new Set([
  'tvmaze.com',
  'www.tvmaze.com',
  'themoviedb.org',
  'www.themoviedb.org',
  'developer.themoviedb.org',
]);

// Keep the renderer limited to packaged code and the selected catalog providers.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://static.tvmaze.com https://image.tmdb.org",
  "font-src 'self'",
  'connect-src https://api.tvmaze.com https://api.themoviedb.org https://www.omdbapi.com',
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
].join('; ');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function isAppOrigin(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'whatsnext:' &&
      parsed.hostname === 'app' &&
      parsed.port === '' &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function isAppNavigation(url) {
  if (!isAppOrigin(url)) return false;
  const parsed = new URL(url);
  return parsed.pathname === '/' || parsed.pathname === '/index.html';
}

function isAllowedExternalUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port)
      return false;
    if (SOURCE_HOSTS.has(parsed.hostname)) return true;
    if (
      parsed.hostname === 'www.imdb.com' &&
      /^\/title\/tt\d{7,12}\/$/.test(parsed.pathname) &&
      !parsed.search &&
      !parsed.hash
    )
      return true;
    if (
      parsed.hostname === 'www.omdbapi.com' &&
      ['/', '/apikey.aspx'].includes(parsed.pathname) &&
      !parsed.search &&
      !parsed.hash
    )
      return true;
    if (
      parsed.hostname === 'creativecommons.org' &&
      /^\/licenses\/(?:by-sa|by-nc)\/4\.0\/?$/.test(parsed.pathname)
    )
      return true;
    return (
      parsed.hostname === 'github.com' &&
      (parsed.pathname === '/beryllium22/whats-next-watchlist' ||
        parsed.pathname.startsWith('/beryllium22/whats-next-watchlist/'))
    );
  } catch {
    return false;
  }
}

/** Resolve only regular build asset names; callers also check the build inventory. */
function resolveAssetPath(distRoot, url) {
  if (!isAppOrigin(url)) return null;
  try {
    // Reject attempted traversal even when the URL parser would normalize it.
    const rawPath = url.replace(/^whatsnext:\/\/[^/]+/i, '').split(/[?#]/, 1)[0];
    const decodedRaw = decodeURIComponent(rawPath);
    if (
      decodedRaw.includes('\\') ||
      decodedRaw.split('/').some((part) => part === '..' || part === '.')
    )
      return null;
    const parsed = new URL(url);
    const pathname = decodeURIComponent(parsed.pathname === '/' ? '/index.html' : parsed.pathname);
    if (!/^\/[A-Za-z0-9_./-]+$/.test(pathname)) return null;
    if (pathname.split('/').some((part) => part.startsWith('.'))) return null;
    const root = path.resolve(distRoot);
    const candidate = path.resolve(root, `.${pathname}`);
    const relative = path.relative(root, candidate);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    const contentType = MIME_TYPES[path.extname(candidate).toLowerCase()];
    return contentType ? { path: candidate, relative, contentType } : null;
  } catch {
    return null;
  }
}

module.exports = {
  APP_URL,
  CONTENT_SECURITY_POLICY,
  isAppOrigin,
  isAppNavigation,
  isAllowedExternalUrl,
  resolveAssetPath,
};
