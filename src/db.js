const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'recipes.db');

let dbInstance = null;

function getDb() {
  if (dbInstance) return dbInstance;

  if (DB_PATH !== ':memory:') {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  initSchema(db);
  dbInstance = db;
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Main',
      platform TEXT NOT NULL CHECK(platform IN ('youtube', 'facebook', 'other')),
      source_url TEXT NOT NULL,
      video_id TEXT NOT NULL DEFAULT '',
      embed_url TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT '',
      prep_minutes INTEGER NOT NULL DEFAULT 10,
      cook_minutes INTEGER NOT NULL DEFAULT 15,
      servings INTEGER NOT NULL DEFAULT 2,
      steps_text TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category);
    CREATE INDEX IF NOT EXISTS idx_recipes_favorite ON recipes(is_favorite);
    CREATE INDEX IF NOT EXISTS idx_recipes_created_at ON recipes(created_at DESC);

    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      group_name TEXT NOT NULL DEFAULT '',
      quantity REAL,
      unit TEXT NOT NULL DEFAULT '',
      item TEXT NOT NULL,
      raw_line TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_ingredients_recipe ON ingredients(recipe_id, sort_order);

    CREATE VIRTUAL TABLE IF NOT EXISTS recipes_fts USING fts5(
      recipe_id UNINDEXED,
      title,
      summary,
      category,
      ingredients_text,
      notes
    );
  `);
}

function syncRecipeFts(db, recipeId) {
  db.prepare('DELETE FROM recipes_fts WHERE recipe_id = ?').run(recipeId);

  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(recipeId);
  if (!recipe) return;

  const ingRows = db
    .prepare('SELECT raw_line, item, group_name FROM ingredients WHERE recipe_id = ? ORDER BY sort_order ASC')
    .all(recipeId);

  const ingredientsText = ingRows
    .map((r) => [r.group_name, r.raw_line, r.item].filter(Boolean).join(' '))
    .join(' ');

  db.prepare(
    'INSERT INTO recipes_fts (recipe_id, title, summary, category, ingredients_text, notes) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    recipe.id,
    recipe.title,
    recipe.summary,
    recipe.category,
    ingredientsText,
    recipe.notes
  );
}

module.exports = {
  getDb,
  syncRecipeFts,
};
