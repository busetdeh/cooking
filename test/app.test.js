const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.DB_PATH = ':memory:';

const { parseVideoUrl } = require('../src/videoParser');
const { parseIngredientsText, groupIngredients } = require('../src/recipeHelpers');
const repo = require('../src/recipeRepo');
const app = require('../src/server');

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

test('SQLite CRUD and FTS5 ingredient search work end-to-end', () => {
  const created = repo.createRecipe({
    title: 'Garlic Butter Tofu',
    summary: 'Crispy tofu in garlic sauce',
    category: 'Dinner',
    source_url: 'https://www.youtube.com/shorts/abcdefghijk',
    prep_minutes: 5,
    cook_minutes: 12,
    servings: 2,
    ingredients_text: '300 g firm tofu\n4 cloves garlic',
    steps_text: 'Pan fry tofu\nAdd garlic sauce',
    is_favorite: '1',
  });

  assert.equal(created.slug, 'garlic-butter-tofu');
  assert.equal(created.ingredients.length, 2);

  // Search by ingredient ("tofu")
  const foundByIngredient = repo.listRecipes({ q: 'tofu' });
  assert.equal(foundByIngredient.length, 1);
  assert.equal(foundByIngredient[0].title, 'Garlic Butter Tofu');

  // Update
  const updated = repo.updateRecipe(created.id, {
    title: 'Spicy Garlic Tofu',
    category: 'Dinner',
    source_url: 'https://www.youtube.com/shorts/abcdefghijk',
    ingredients_text: '300 g firm tofu\n1 tbsp chili crisp',
    steps_text: 'Pan fry tofu\nToss with chili crisp',
  });
  assert.equal(updated.slug, 'spicy-garlic-tofu');

  const foundAfterUpdate = repo.listRecipes({ q: 'chili' });
  assert.equal(foundAfterUpdate.length, 1);

  repo.deleteRecipe(created.id);
  const afterDelete = repo.listRecipes({ q: 'chili' });
  assert.equal(afterDelete.length, 0);
});

test('HTTP server renders SSR pages and handles form submission without client JS', async () => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Create via POST /admin/new
    const body = new URLSearchParams({
      title: 'Test Crispy Potatoes',
      category: 'Sides',
      source_url: 'https://www.youtube.com/shorts/test123456',
      ingredients_text: '2 tbsp olive oil\n500 g baby potatoes',
      steps_text: 'Boil\nRoast',
    }).toString();

    const postRes = await fetch(`${baseUrl}/admin/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'manual',
    });
    assert.equal(postRes.status, 302);
    const location = postRes.headers.get('location');
    assert.equal(location, '/recipes/test-crispy-potatoes');

    // View recipe with ?scale=2&embed=1 (zero-JS mode)
    const detailRes = await fetch(`${baseUrl}${location}?scale=2&embed=1`);
    assert.equal(detailRes.status, 200);
    const html = await detailRes.text();
    assert.ok(html.includes('Test Crispy Potatoes'));
    assert.ok(html.includes('4 tbsp'));
    assert.ok(html.includes('1000 g'));
    assert.ok(html.includes('<iframe'));

    // Search homepage & catalog
    const catalogRes = await fetch(`${baseUrl}/recipes?q=olive`);
    assert.equal(catalogRes.status, 200);
    const catalogHtml = await catalogRes.text();
    assert.ok(catalogHtml.includes('Test Crispy Potatoes'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
