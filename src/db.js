const { Pool } = require('pg');

let poolInstance = null;
let schemaPromise = null;

function getPool() {
  if (poolInstance) return poolInstance;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || connectionString.includes('YOUR_')) {
    throw new Error('DATABASE_URL is not configured. Set it in .env.local or environment variables.');
  }

  const useSsl = process.env.PGSSL !== 'disable';

  poolInstance = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  return poolInstance;
}

async function ensureSchema() {
  if (schemaPromise) return schemaPromise;

  const pool = getPool();
  schemaPromise = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS recipes (
        id SERIAL PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'Main',
        platform TEXT NOT NULL CHECK (platform IN ('youtube', 'facebook', 'other')),
        source_url TEXT NOT NULL,
        video_id TEXT NOT NULL DEFAULT '',
        embed_url TEXT NOT NULL DEFAULT '',
        thumbnail_url TEXT NOT NULL DEFAULT '',
        prep_minutes INTEGER NOT NULL DEFAULT 10,
        cook_minutes INTEGER NOT NULL DEFAULT 15,
        servings INTEGER NOT NULL DEFAULT 2,
        ingredients_html TEXT NOT NULL DEFAULT '',
        steps_text TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
        search_text TEXT NOT NULL DEFAULT '',
        search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', coalesce(search_text, ''))) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE recipes ADD COLUMN IF NOT EXISTS ingredients_html TEXT NOT NULL DEFAULT '';

      CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category);
      CREATE INDEX IF NOT EXISTS idx_recipes_favorite ON recipes(is_favorite);
      CREATE INDEX IF NOT EXISTS idx_recipes_created_at ON recipes(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_recipes_search_vector ON recipes USING GIN(search_vector);

      CREATE TABLE IF NOT EXISTS ingredients (
        id SERIAL PRIMARY KEY,
        recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        group_name TEXT NOT NULL DEFAULT '',
        quantity DOUBLE PRECISION,
        unit TEXT NOT NULL DEFAULT '',
        item TEXT NOT NULL,
        raw_line TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_ingredients_recipe ON ingredients(recipe_id, sort_order);

      ALTER TABLE recipes ENABLE ROW LEVEL SECURITY;
      ALTER TABLE ingredients ENABLE ROW LEVEL SECURITY;
    `);
  })().catch((err) => {
    schemaPromise = null;
    throw err;
  });

  return schemaPromise;
}

async function closePool() {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    schemaPromise = null;
  }
}

module.exports = {
  getPool,
  ensureSchema,
  closePool,
};
