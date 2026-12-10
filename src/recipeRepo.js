const { getPool, ensureSchema } = require('./db');
const { parseVideoUrl } = require('./videoParser');
const { slugify, parseIngredientsText } = require('./recipeHelpers');

async function generateUniqueSlug(client, title, excludeId = null) {
  const base = slugify(title);
  let candidate = base;
  let counter = 2;

  while (true) {
    const res = excludeId
      ? await client.query('SELECT id FROM recipes WHERE slug = $1 AND id <> $2', [candidate, excludeId])
      : await client.query('SELECT id FROM recipes WHERE slug = $1', [candidate]);

    if (res.rows.length === 0) return candidate;
    candidate = `${base}-${counter}`;
    counter += 1;
  }
}

function buildSearchText(data) {
  const ingPart = data.ingredients
    .map((ing) => [ing.group_name, ing.raw_line, ing.item].filter(Boolean).join(' '))
    .join(' ');
  return [data.title, data.summary, data.category, ingPart, data.notes]
    .filter(Boolean)
    .join(' ');
}

function normalizeRecipeInput(input) {
  const parsedVideo = parseVideoUrl(input.source_url);
  const title = String(input.title || '').trim();
  if (!title) {
    throw new Error('Recipe title is required.');
  }
  if (!parsedVideo.canonicalUrl) {
    throw new Error('A valid http(s) YouTube Shorts or Facebook Shorts URL is required.');
  }

  const thumbnailUrl = String(input.thumbnail_url || '').trim() || parsedVideo.thumbnailUrl;
  const ingredients = parseIngredientsText(input.ingredients_text || '');

  const normalized = {
    title,
    summary: String(input.summary || '').trim(),
    category: String(input.category || 'Main').trim() || 'Main',
    platform: parsedVideo.platform,
    source_url: parsedVideo.canonicalUrl,
    video_id: parsedVideo.videoId,
    embed_url: parsedVideo.embedUrl,
    thumbnail_url: thumbnailUrl,
    prep_minutes: Math.max(0, parseInt(input.prep_minutes, 10) || 0),
    cook_minutes: Math.max(0, parseInt(input.cook_minutes, 10) || 0),
    servings: Math.max(1, parseInt(input.servings, 10) || 2),
    steps_text: String(input.steps_text || '').trim(),
    notes: String(input.notes || '').trim(),
    is_favorite: Boolean(input.is_favorite && input.is_favorite !== '0' && input.is_favorite !== 'false'),
    ingredients,
  };

  normalized.search_text = buildSearchText(normalized);
  return normalized;
}

async function insertIngredients(client, recipeId, ingredients) {
  for (let idx = 0; idx < ingredients.length; idx += 1) {
    const ing = ingredients[idx];
    await client.query(
      `INSERT INTO ingredients (recipe_id, group_name, quantity, unit, item, raw_line, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [recipeId, ing.group_name, ing.quantity, ing.unit, ing.item, ing.raw_line, idx]
    );
  }
}

async function listRecipes({ q = '', category = '', platform = '', favoriteOnly = false, limit = 50, offset = 0 } = {}) {
  await ensureSchema();
  const pool = getPool();

  const where = [];
  const params = [];
  let idx = 1;

  if (category) {
    where.push(`r.category = $${idx++}`);
    params.push(category);
  }
  if (platform) {
    where.push(`r.platform = $${idx++}`);
    params.push(platform);
  }
  if (favoriteOnly) {
    where.push('r.is_favorite = TRUE');
  }

  const trimmedQuery = String(q || '').trim();
  let orderClause = 'ORDER BY r.created_at DESC, r.id DESC';
  if (trimmedQuery) {
    const qParam = idx++;
    const likeParam = idx++;
    params.push(trimmedQuery, `%${trimmedQuery}%`);
    where.push(`(r.search_vector @@ websearch_to_tsquery('simple', $${qParam}) OR r.search_text ILIKE $${likeParam})`);
    orderClause = `ORDER BY ts_rank(r.search_vector, websearch_to_tsquery('simple', $${qParam})) DESC, r.created_at DESC, r.id DESC`;
  }

  const limitParam = idx++;
  const offsetParam = idx++;
  params.push(limit, offset);

  const sql = `
    SELECT r.*,
      (SELECT COUNT(*)::int FROM ingredients i WHERE i.recipe_id = r.id) AS ingredient_count
    FROM recipes r
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ${orderClause}
    LIMIT $${limitParam} OFFSET $${offsetParam}
  `;

  const res = await pool.query(sql, params);
  return res.rows;
}

async function listCategories() {
  await ensureSchema();
  const pool = getPool();
  const res = await pool.query(`
    SELECT category, COUNT(*)::int AS count
    FROM recipes
    GROUP BY category
    ORDER BY count DESC, category ASC
  `);
  return res.rows;
}

async function countRecipes({ q = '', category = '', platform = '', favoriteOnly = false } = {}) {
  await ensureSchema();
  const pool = getPool();
  const where = [];
  const params = [];
  let idx = 1;

  if (category) {
    where.push(`r.category = $${idx++}`);
    params.push(category);
  }
  if (platform) {
    where.push(`r.platform = $${idx++}`);
    params.push(platform);
  }
  if (favoriteOnly) {
    where.push('r.is_favorite = TRUE');
  }

  const trimmedQuery = String(q || '').trim();
  if (trimmedQuery) {
    const qParam = idx++;
    const likeParam = idx++;
    params.push(trimmedQuery, `%${trimmedQuery}%`);
    where.push(`(r.search_vector @@ websearch_to_tsquery('simple', $${qParam}) OR r.search_text ILIKE $${likeParam})`);
  }

  const res = await pool.query(
    `SELECT COUNT(*)::int AS count FROM recipes r ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
    params
  );
  return res.rows[0]?.count || 0;
}

async function getRecipeStats() {
  await ensureSchema();
  const pool = getPool();
  const res = await pool.query(`
    SELECT
      COUNT(*)::int AS total,
      COALESCE(ROUND(AVG(prep_minutes + cook_minutes)), 0)::int AS avg_total_minutes
    FROM recipes
  `);
  return res.rows[0] || { total: 0, avg_total_minutes: 0 };
}

async function getRecipeBySlug(slug) {
  await ensureSchema();
  const pool = getPool();
  const recipeRes = await pool.query('SELECT * FROM recipes WHERE slug = $1', [slug]);
  const recipe = recipeRes.rows[0];
  if (!recipe) return null;

  const [ingRes, relatedRes] = await Promise.all([
    pool.query('SELECT * FROM ingredients WHERE recipe_id = $1 ORDER BY sort_order ASC, id ASC', [recipe.id]),
    pool.query(
      `SELECT r.*,
         (SELECT COUNT(*)::int FROM ingredients i WHERE i.recipe_id = r.id) AS ingredient_count
       FROM recipes r
       WHERE r.id <> $1 AND r.category = $2
       ORDER BY r.is_favorite DESC, r.created_at DESC
       LIMIT 3`,
      [recipe.id, recipe.category]
    ),
  ]);

  return {
    ...recipe,
    ingredients: ingRes.rows,
    related: relatedRes.rows,
  };
}

async function getRecipeById(id) {
  await ensureSchema();
  const pool = getPool();
  const recipeId = Number(id);
  if (!Number.isInteger(recipeId) || recipeId <= 0) return null;

  const recipeRes = await pool.query('SELECT * FROM recipes WHERE id = $1', [recipeId]);
  const recipe = recipeRes.rows[0];
  if (!recipe) return null;

  const ingRes = await pool.query(
    'SELECT * FROM ingredients WHERE recipe_id = $1 ORDER BY sort_order ASC, id ASC',
    [recipe.id]
  );

  return { ...recipe, ingredients: ingRes.rows };
}

async function createRecipe(input) {
  await ensureSchema();
  const pool = getPool();
  const data = normalizeRecipeInput(input);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const slug = await generateUniqueSlug(client, data.title);

    const insertRes = await client.query(
      `INSERT INTO recipes (
        slug, title, summary, category, platform, source_url,
        video_id, embed_url, thumbnail_url, prep_minutes, cook_minutes,
        servings, steps_text, notes, is_favorite, search_text
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      RETURNING id`,
      [
        slug,
        data.title,
        data.summary,
        data.category,
        data.platform,
        data.source_url,
        data.video_id,
        data.embed_url,
        data.thumbnail_url,
        data.prep_minutes,
        data.cook_minutes,
        data.servings,
        data.steps_text,
        data.notes,
        data.is_favorite,
        data.search_text,
      ]
    );

    const recipeId = insertRes.rows[0].id;
    await insertIngredients(client, recipeId, data.ingredients);
    await client.query('COMMIT');

    return await getRecipeById(recipeId);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function updateRecipe(id, input) {
  await ensureSchema();
  const pool = getPool();
  const recipeId = Number(id);
  const existingRes = await pool.query('SELECT * FROM recipes WHERE id = $1', [recipeId]);
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new Error('Recipe not found.');
  }

  const data = normalizeRecipeInput(input);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const slug =
      existing.title === data.title
        ? existing.slug
        : await generateUniqueSlug(client, data.title, recipeId);

    await client.query(
      `UPDATE recipes SET
        slug = $1, title = $2, summary = $3, category = $4, platform = $5, source_url = $6,
        video_id = $7, embed_url = $8, thumbnail_url = $9, prep_minutes = $10, cook_minutes = $11,
        servings = $12, steps_text = $13, notes = $14, is_favorite = $15, search_text = $16,
        updated_at = NOW()
       WHERE id = $17`,
      [
        slug,
        data.title,
        data.summary,
        data.category,
        data.platform,
        data.source_url,
        data.video_id,
        data.embed_url,
        data.thumbnail_url,
        data.prep_minutes,
        data.cook_minutes,
        data.servings,
        data.steps_text,
        data.notes,
        data.is_favorite,
        data.search_text,
        recipeId,
      ]
    );

    await client.query('DELETE FROM ingredients WHERE recipe_id = $1', [recipeId]);
    await insertIngredients(client, recipeId, data.ingredients);
    await client.query('COMMIT');

    return await getRecipeById(recipeId);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function toggleFavorite(id) {
  await ensureSchema();
  const pool = getPool();
  const recipeId = Number(id);
  await pool.query(
    `UPDATE recipes
     SET is_favorite = NOT is_favorite,
         updated_at = NOW()
     WHERE id = $1`,
    [recipeId]
  );
}

async function deleteRecipe(id) {
  await ensureSchema();
  const pool = getPool();
  const recipeId = Number(id);
  await pool.query('DELETE FROM recipes WHERE id = $1', [recipeId]);
}

module.exports = {
  listRecipes,
  listCategories,
  countRecipes,
  getRecipeStats,
  getRecipeBySlug,
  getRecipeById,
  createRecipe,
  updateRecipe,
  toggleFavorite,
  deleteRecipe,
};
