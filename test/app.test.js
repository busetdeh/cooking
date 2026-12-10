const test = require('node:test');
const assert = require('node:assert/strict');

require('../src/env').loadLocalEnv();

const { parseVideoUrl } = require('../src/videoParser');
const { parseIngredientsText, groupIngredients } = require('../src/recipeHelpers');
const { sanitizeWysiwygHtml } = require('../src/htmlSanitizer');
const { closePool } = require('../src/db');
const repo = require('../src/recipeRepo');
const app = require('../src/server');

test.after(async () => {
  await closePool();
});

test('parseVideoUrl handles YouTube Shorts and Facebook Reels safely', () => {
  const yt = parseVideoUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share');
  assert.equal(yt.platform, 'youtube');
  assert.equal(yt.videoId, 'dQw4w9WgXcQ');
  assert.equal(yt.embedUrl, 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0');
  assert.equal(yt.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');

  const fb = parseVideoUrl('https://www.facebook.com/reel/9876543210');
  assert.equal(fb.platform, 'facebook');
  assert.equal(fb.videoId, '9876543210');
  assert.ok(fb.embedUrl.includes('facebook.com/plugins/video.php'));

  const bad = parseVideoUrl('javascript:alert(1)');
  assert.equal(bad.canonicalUrl, '');
  assert.equal(bad.embedUrl, '');
});

test('parseIngredientsText and groupIngredients scale fractions cleanly', () => {
  const parsed = parseIngredientsText('## Sauce\n1/2 cup soy sauce\n2 tbsp sesame oil\nSalt to taste');
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].group_name, 'Sauce');
  assert.equal(parsed[0].quantity, 0.5);
  assert.equal(parsed[0].unit, 'cup');

  const groups = groupIngredients(parsed, 3);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items[0].scaledQuantityText, '1 1/2');
  assert.equal(groups[0].items[1].scaledQuantityText, '6');
  assert.equal(groups[0].items[2].scaledQuantityText, '');
});

test('WYSIWYG HTML sanitizer strips dangerous tags and extracts grouped ingredients', () => {
  const dirty = '<h3>For the Sauce</h3><ul><li><strong>2 tbsp</strong> soy sauce</li></ul><script>alert(1)</script><p onclick="bad()">Tip</p>';
  const clean = sanitizeWysiwygHtml(dirty);
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(clean.includes('<h3>For the Sauce</h3>'));
  assert.ok(clean.includes('<strong>2 tbsp</strong>'));

  const parsed = parseIngredientsText(dirty);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].group_name, 'For the Sauce');
  assert.equal(parsed[0].quantity, 2);
  assert.equal(parsed[0].unit, 'tbsp');
  assert.equal(parsed[0].item, 'soy sauce');
});

test('Supabase Postgres CRUD and full-text ingredient search work end-to-end', async () => {
  const uniqueToken = `tofutest${Date.now()}`;
  const created = await repo.createRecipe({
    title: `Garlic Butter ${uniqueToken}`,
    summary: 'Crispy tofu in garlic sauce',
    category: 'Dinner',
    source_url: 'https://www.youtube.com/shorts/abcdefghijk',
    prep_minutes: 5,
    cook_minutes: 12,
    servings: 2,
    ingredients_text: `300 g firm ${uniqueToken}\n4 cloves garlic`,
    steps_text: 'Pan fry tofu\nAdd garlic sauce',
    is_favorite: '1',
  });

  try {
    assert.ok(created.id > 0);
    assert.equal(created.ingredients.length, 2);

    const foundByIngredient = await repo.listRecipes({ q: uniqueToken });
    assert.equal(foundByIngredient.length, 1);
    assert.equal(foundByIngredient[0].id, created.id);

    const updatedToken = `chilicrisp${Date.now()}`;
    const updated = await repo.updateRecipe(created.id, {
      title: `Spicy Garlic ${uniqueToken}`,
      category: 'Dinner',
      source_url: 'https://www.youtube.com/shorts/abcdefghijk',
      ingredients_text: `300 g firm tofu\n1 tbsp ${updatedToken}`,
      steps_text: 'Pan fry tofu\nToss with chili crisp',
    });
    assert.ok(updated.slug.startsWith('spicy-garlic-'));

    const foundAfterUpdate = await repo.listRecipes({ q: updatedToken });
    assert.equal(foundAfterUpdate.length, 1);
    assert.equal(foundAfterUpdate[0].id, created.id);
  } finally {
    await repo.deleteRecipe(created.id);
  }

  const afterDelete = await repo.listRecipes({ q: uniqueToken });
  assert.equal(afterDelete.length, 0);
});

test('HTTP server protects /admin with login and renders SSR pages without client JS', async () => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  let createdId = null;
  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Unauthenticated /admin redirects to /login
    const unauthRes = await fetch(`${baseUrl}/admin`, { redirect: 'manual' });
    assert.equal(unauthRes.status, 302);
    assert.ok((unauthRes.headers.get('location') || '').startsWith('/login'));

    // 2. GET /login renders login page
    const loginPageRes = await fetch(`${baseUrl}/login`);
    assert.equal(loginPageRes.status, 200);
    assert.ok((await loginPageRes.text()).includes('Kitchen Login'));

    // 3. Invalid password returns 401
    const badLoginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        username: process.env.ADMIN_USERNAME || 'busetdeh',
        password: 'wrong-password',
      }).toString(),
    });
    assert.equal(badLoginRes.status, 401);

    // 4. Valid login sets session cookie
    const goodLoginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        username: process.env.ADMIN_USERNAME || 'busetdeh',
        password: process.env.ADMIN_PASSWORD || '',
        next: '/admin',
      }).toString(),
      redirect: 'manual',
    });
    assert.equal(goodLoginRes.status, 302);
    assert.equal(goodLoginRes.headers.get('location'), '/admin');
    const setCookie = goodLoginRes.headers.get('set-cookie') || '';
    const sessionCookie = setCookie.split(';')[0];
    assert.ok(sessionCookie.startsWith('recipes_session='));

    // 5. Authenticated POST /admin/new creates recipe
    const uniqueTitle = `Test Crispy Potatoes ${Date.now()}`;
    const body = new URLSearchParams({
      title: uniqueTitle,
      category: 'Sides',
      source_url: 'https://www.youtube.com/shorts/test123456',
      ingredients_text: '2 tbsp olive oil\n500 g baby potatoes',
      steps_text: 'Boil\nRoast',
    }).toString();

    const postRes = await fetch(`${baseUrl}/admin/new`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: sessionCookie,
      },
      body,
      redirect: 'manual',
    });
    assert.equal(postRes.status, 302);
    const location = postRes.headers.get('location');
    assert.ok(location && location.startsWith('/recipes/test-crispy-potatoes-'));

    const slug = location.replace('/recipes/', '');
    const loaded = await repo.getRecipeBySlug(slug);
    createdId = loaded.id;

    // 6. Public SSR recipe page works without login and supports ?scale=2&embed=1
    const detailRes = await fetch(`${baseUrl}${location}?scale=2&embed=1`);
    assert.equal(detailRes.status, 200);
    const html = await detailRes.text();
    assert.ok(html.includes(uniqueTitle));
    assert.ok(html.includes('4 tbsp'));
    assert.ok(html.includes('1000 g'));
    assert.ok(html.includes('<iframe'));

    const catalogRes = await fetch(`${baseUrl}/recipes?q=${encodeURIComponent(uniqueTitle)}`);
    assert.equal(catalogRes.status, 200);
    const catalogHtml = await catalogRes.text();
    assert.ok(catalogHtml.includes(uniqueTitle));

    // 7. Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/logout`, {
      headers: { Cookie: sessionCookie },
      redirect: 'manual',
    });
    assert.equal(logoutRes.status, 302);
    assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
  } finally {
    if (createdId) {
      await repo.deleteRecipe(createdId);
    }
    await new Promise((resolve) => server.close(resolve));
  }
});
