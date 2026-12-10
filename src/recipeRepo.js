const { getDb, syncRecipeFts } = require('./db');
const { parseVideoUrl } = require('./videoParser');
const { slugify, parseIngredientsText } = require('./recipeHelpers');

function buildSafeFtsQuery(raw) {
  const tokens = String(raw || '')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["*^():]/g, '').trim())
    .filter(Boolean);

  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' AND ');
}

function generateUniqueSlug(db, title, excludeId = null) {
  const base = slugify(title);
  let candidate = base;
  let counter = 2;

  while (true) {
    const existing = excludeId
      ? db.prepare('SELECT id FROM recipes WHERE slug = ? AND id != ?').get(candidate, excludeId)
      : db.prepare('SELECT id FROM recipes WHERE slug = ?').get(candidate);

    if (!existing) return candidate;
    candidate = `${base}-${counter}`;
    counter += 1;
  }
}

function listRecipes({ q = '', category = '', platform = '', favoriteOnly = false, limit = 50, offset = 0 } = {}) {
  const db = getDb();
  const ftsQuery = buildSafeFtsQuery(q);

  const where = [];
  const params = [];

  if (category) {
    where.push('r.category = ?');
    params.push(category);
  }
  if (platform) {
    where.push('r.platform = ?');
    params.push(platform);
  }
  if (favoriteOnly) {
    where.push('r.is_favorite = 1');
  }

  let sql;
  if (ftsQuery) {
    where.push('recipes_fts MATCH ?');
    params.push(ftsQuery);
    sql = `
      SELECT r.*,
        (SELECT COUNT(*) FROM ingredients i WHERE i.recipe_id = r.id) AS ingredient_count
      FROM recipes r
      JOIN recipes_fts ON recipes_fts.recipe_id = r.id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY rank, r.created_at DESC
      LIMIT ? OFFSET ?
    `;
  } else {
    sql = `
      SELECT r.*,
        (SELECT COUNT(*) FROM ingredients i WHERE i.recipe_id = r.id) AS ingredient_count
      FROM recipes r
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ? OFFSET ?
    `;
  }

  params.push(limit, offset);
  return db.prepare(sql).all(...params);
}

function listCategories() {
  const db = getDb();
  return db
    .prepare(
      `SELECT category, COUNT(*) AS count
       FROM recipes
       GROUP BY category
       ORDER BY count DESC, category ASC`
    )
    .all();
}

function getRecipeBySlug(slug) {
  const db = getDb();
  const recipe = db.prepare('SELECT * FROM recipes WHERE slug = ?').get(slug);
  if (!recipe) return null;

  const ingredients = db
    .prepare('SELECT * FROM ingredients WHERE recipe_id = ? ORDER BY sort_order ASC, id ASC')
    .all(recipe.id);

  const related = db
    .prepare(
      `SELECT * FROM recipes
       WHERE id != ? AND category = ?
       ORDER BY is_favorite DESC, created_at DESC
       LIMIT 3`
    )
    .all(recipe.id, recipe.category);

  return { ...recipe, ingredients, related };
}

function getRecipeById(id) {
  const db = getDb();
  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(Number(id));
  if (!recipe) return null;

  const ingredients = db
    .prepare('SELECT * FROM ingredients WHERE recipe_id = ? ORDER BY sort_order ASC, id ASC')
    .all(recipe.id);

  return { ...recipe, ingredients };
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

  return {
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
    is_favorite: input.is_favorite ? 1 : 0,
    ingredients: parseIngredientsText(input.ingredients_text || ''),
  };
}

function insertIngredients(db, recipeId, ingredients) {
  const stmt = db.prepare(
    `INSERT INTO ingredients (recipe_id, group_name, quantity, unit, item, raw_line, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  ingredients.forEach((ing, idx) => {
    stmt.run(
      recipeId,
      ing.group_name,
      ing.quantity,
      ing.unit,
      ing.item,
      ing.raw_line,
      idx
    );
  });
}

function createRecipe(input) {
  const db = getDb();
  const data = normalizeRecipeInput(input);
  const slug = generateUniqueSlug(db, data.title);

  db.exec('BEGIN');
  try {
    const info = db
      .prepare(
        `INSERT INTO recipes (
          slug, title, summary, category, platform, source_url,
          video_id, embed_url, thumbnail_url, prep_minutes, cook_minutes,
          servings, steps_text, notes, is_favorite
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        data.is_favorite
      );

    const recipeId = Number(info.lastInsertRowid);
    insertIngredients(db, recipeId, data.ingredients);
    syncRecipeFts(db, recipeId);
    db.exec('COMMIT');

    return getRecipeById(recipeId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function updateRecipe(id, input) {
  const db = getDb();
  const recipeId = Number(id);
  const existing = db.prepare('SELECT * FROM recipes WHERE id = ?').get(recipeId);
  if (!existing) {
    throw new Error('Recipe not found.');
  }

  const data = normalizeRecipeInput(input);
  const slug =
    existing.title === data.title
      ? existing.slug
      : generateUniqueSlug(db, data.title, recipeId);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE recipes SET
        slug = ?, title = ?, summary = ?, category = ?, platform = ?, source_url = ?,
        video_id = ?, embed_url = ?, thumbnail_url = ?, prep_minutes = ?, cook_minutes = ?,
        servings = ?, steps_text = ?, notes = ?, is_favorite = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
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
      recipeId
    );

    db.prepare('DELETE FROM ingredients WHERE recipe_id = ?').run(recipeId);
    insertIngredients(db, recipeId, data.ingredients);
    syncRecipeFts(db, recipeId);
    db.exec('COMMIT');

    return getRecipeById(recipeId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function toggleFavorite(id) {
  const db = getDb();
  const recipeId = Number(id);
  db.prepare(
    `UPDATE recipes
     SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(recipeId);
}

function deleteRecipe(id) {
  const db = getDb();
  const recipeId = Number(id);
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM recipes_fts WHERE recipe_id = ?').run(recipeId);
    db.prepare('DELETE FROM recipes WHERE id = ?').run(recipeId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  listRecipes,
  listCategories,
  getRecipeBySlug,
  getRecipeById,
  createRecipe,
  updateRecipe,
  toggleFavorite,
  deleteRecipe,
};
