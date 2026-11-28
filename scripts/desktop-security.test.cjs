'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const {
  isAllowedExternalUrl,
  isAppNavigation,
  resolveAssetPath,
} = require('../electron/security.cjs');

const root = path.resolve('dist');

test('the custom app protocol only resolves the packaged app origin', () => {
  assert.equal(resolveAssetPath(root, 'whatsnext://app/').path, path.join(root, 'index.html'));
  assert.equal(
    resolveAssetPath(root, 'whatsnext://app/assets/index-Ab_12.js').contentType,
    'text/javascript; charset=utf-8',
  );
  for (const url of [
    'file:///etc/passwd',
    'https://app/index.html',
    'whatsnext://other/index.html',
    'whatsnext://user@app/index.html',
    'whatsnext://app:5000/index.html',
    'whatsnext://app/.env',
    'whatsnext://app/main.cjs',
    'whatsnext://app/%00.png',
    'whatsnext://app/%zz.png',
  ])
    assert.equal(resolveAssetPath(root, url), null, url);
});

test('encoded, plain and Windows traversal cannot escape the asset root', () => {
  for (const url of [
    'whatsnext://app/../../secret.json',
    'whatsnext://app/assets/../secret.json',
    'whatsnext://app/%2e%2e/secret.json',
    'whatsnext://app/assets/%2e%2e%2fsecret.json',
    'whatsnext://app/%252e%252e%252fsecret.json',
    'whatsnext://app/..%5csecret.json',
    'whatsnext://app/C:/secret.json',
    'whatsnext://app/\\server\\share\\secret.json',
  ])
    assert.equal(resolveAssetPath(root, url), null, url);
});

test('external browser openings use exact HTTPS provider/project hosts', () => {
  for (const url of [
    'https://www.tvmaze.com/shows/1/under-the-dome',
    'https://www.themoviedb.org/tv/123',
    'https://developer.themoviedb.org/docs/authentication-application',
    'https://creativecommons.org/licenses/by-sa/4.0/',
    'https://github.com/beryllium22/whats-next-watchlist/blob/main/README.md',
  ])
    assert.equal(isAllowedExternalUrl(url), true, url);
  for (const url of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'http://www.tvmaze.com',
    'https://www.tvmaze.com.evil.test',
    'https://www.tvmaze.com@evil.test',
    'https://evil.test@www.tvmaze.com',
    'https://www.tvmaze.com:8443/',
    'https://github.com/other/repo',
    'https://github.com/beryllium22/unrelated-project/pull/1',
    'https://github.com/beryllium22/whats-next-watchlist-evil',
    'https://creativecommons.org/other',
    'not a URL',
  ])
    assert.equal(isAllowedExternalUrl(url), false, url);
});

test('the desktop window cannot navigate to assets or remote content', () => {
  assert.equal(isAppNavigation('whatsnext://app/#library'), true);
  assert.equal(isAppNavigation('whatsnext://app/index.html'), true);
  assert.equal(isAppNavigation('whatsnext://app/assets/app.js'), false);
  assert.equal(isAppNavigation('https://www.tvmaze.com/'), false);
});

test('optional rating links are narrowly scoped and credential URLs cannot be opened', () => {
  assert.equal(isAllowedExternalUrl('https://www.imdb.com/title/tt1234567/'), true);
  assert.equal(isAllowedExternalUrl('https://www.omdbapi.com/apikey.aspx'), true);
  assert.equal(isAllowedExternalUrl('https://www.omdbapi.com/?apikey=secret'), false);
  assert.equal(isAllowedExternalUrl('https://www.omdbapi.com/other'), false);
  assert.equal(isAllowedExternalUrl('https://www.imdb.com/title/tt1234567/?secret=x'), false);
  assert.equal(isAllowedExternalUrl('https://www.imdb.com.evil.example/title/tt1234567/'), false);
  assert.equal(isAllowedExternalUrl('https://creativecommons.org/licenses/by-nc/4.0/'), true);
});
