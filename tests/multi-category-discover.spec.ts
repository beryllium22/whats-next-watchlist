import { expect, test } from '@playwright/test';
import { checkCategory } from './helpers/categories';

const shows = [
  { id: 901, name: 'Three categories', genres: ['Magic', 'Adventure', 'Fantasy'], type: 'Animation' },
  { id: 902, name: 'One adventure', genres: ['Adventure'], type: 'Documentary' },
  { id: 903, name: 'Only comedy', genres: ['Comedy'], type: 'Scripted' },
].map(show => ({ ...show, image: null, summary: '', rating: { average: 8 } }));

test('three provider categories combine with any/all and show types remain a separate constraint', async ({ page, context }) => {
  const requestedPages: number[] = [];
  await context.route('https://api.tvmaze.com/**', route => {
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    requestedPages.push(n);
    return n ? route.fulfill({ status: 404 }) : route.fulfill({ json: shows });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  const group = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await expect(page.getByTestId('media-card')).toHaveCount(3);
  await checkCategory(group, 'Adventure');
  await checkCategory(group, 'Fantasy');
  await checkCategory(group, 'Magic');
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await group.getByRole('combobox', { name: 'Catalog categories matching', exact: true }).selectOption('all');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(page.getByTestId('media-card')).toContainText('Three categories');
  expect(requestedPages.filter(n => n === 0)).toHaveLength(1);
  await group.getByRole('combobox', { name: 'Catalog categories matching', exact: true }).selectOption('any');
  await checkCategory(group, 'Documentary · show type');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(page.getByTestId('media-card')).toContainText('One adventure');
  await group.getByRole('button', { name: 'Clear categories', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
  await checkCategory(group, 'Fantasy');
  await page.getByRole('group', { name: 'Catalog type', exact: true }).getByRole('button', { name: 'Movies', exact: true }).click();
  await expect(group.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Connect the movie catalog', exact: true })).toBeVisible();
  await page.locator('.catalog-options > summary').click();
  await page.getByLabel('Catalog source', { exact: true }).selectOption('tvmaze');
  await expect(group.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(page.getByTestId('media-card')).toHaveCount(3);
});

test('two-category all matching scans sparse provider pages and preserves explicit exhaustion', async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', route => {
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    return n > 2 ? route.fulfill({ status: 404 }) : route.fulfill({ json: n === 0 ? [shows[2]] : n === 1 ? [shows[1]] : [shows[0]] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  const group = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await checkCategory(group, 'Adventure');
  await checkCategory(group, 'Fantasy');
  await group.getByRole('combobox', { name: 'Catalog categories matching', exact: true }).selectOption('all');
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'View Three categories', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View One adventure', exact: true })).toHaveCount(0);
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByText('You’ve reached the end of these results.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Show more$/ })).toHaveCount(0);
});
