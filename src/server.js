const path = require('node:path');
const express = require('express');
const { loadLocalEnv } = require('./env');

loadLocalEnv();

const { getPool, ensureSchema } = require('./db');
const repo = require('./recipeRepo');
const auth = require('./auth');
const {
  formatIngredientsForTextarea,
  groupIngredients,
  groupSteps,
} = require('./recipeHelpers');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOME_PAGE_SIZE = 6;
const CATALOG_PAGE_SIZE = 9;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1d' }));

function requireAdminAuth(req, res, next) {
  if (!auth.isAuthConfigured()) {
    return next();
  }

  const user = auth.getAuthenticatedUser(req);
  if (user) {
    return next();
  }

  const nextUrl = encodeURIComponent(req.originalUrl || '/admin');
  return res.redirect(`/login?next=${nextUrl}`);
}

function getPage(value) {
  const page = Number.parseInt(value, 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function buildPaginationQuery({ q = '', category = '', platform = '', favoriteOnly = false } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (category) params.set('category', category);
  if (platform) params.set('platform', platform);
  if (favoriteOnly) params.set('fav', '1');
  return params.toString();
}

app.use((req, res, next) => {
  const user = auth.getAuthenticatedUser(req);
  res.locals.currentPath = req.path;
  res.locals.authConfigured = auth.isAuthConfigured();
  res.locals.isAdmin = Boolean(user);
  res.locals.currentUser = user;
  next();
});

app.get('/health', async (_req, res) => {
  await ensureSchema();
  await getPool().query('SELECT 1');
  res.json({ ok: true, database: 'postgres' });
});

// Login & Logout routes (standard HTML form POST — works on all old mobile browsers)
app.get('/login', (req, res) => {
  const nextUrl = auth.getSafeNextUrl(req.query.next, '/admin');
  if (res.locals.isAdmin && auth.isAuthConfigured()) {
    return res.redirect(nextUrl);
  }
  return res.render('login', {
    pageTitle: 'Login — My Shorts Kitchen',
    error: '',
    username: '',
    nextUrl,
  });
});

app.post('/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const nextUrl = auth.getSafeNextUrl(req.body.next, '/admin');

  if (!auth.verifyCredentials(username, password)) {
    return res.status(401).render('login', {
      pageTitle: 'Login — My Shorts Kitchen',
      error: 'Invalid username or password.',
      username,
      nextUrl,
    });
  }

  const token = auth.createSessionToken(username);
  auth.setSessionCookie(req, res, token);
  return res.redirect(nextUrl);
});

app.post('/logout', (_req, res) => {
  auth.clearSessionCookie(res);
  return res.redirect('/');
});

app.get('/logout', (_req, res) => {
  auth.clearSessionCookie(res);
  return res.redirect('/');
});

// Homepage: Dr. Vegan-inspired editorial showcase
app.get('/', async (req, res) => {
  const page = getPage(req.query.page);
  const [categories, latestRecipes, favoriteRecipes, recipeStats, latestTotal] = await Promise.all([
    repo.listCategories(),
    repo.listRecipes({ limit: HOME_PAGE_SIZE, offset: (page - 1) * HOME_PAGE_SIZE }),
    repo.listRecipes({ favoriteOnly: true, limit: 4 }),
    repo.getRecipeStats(),
    repo.countRecipes(),
  ]);
  const totalPages = Math.max(1, Math.ceil(latestTotal / HOME_PAGE_SIZE));

  res.render('home', {
    pageTitle: 'My Shorts Kitchen — Personal Recipe Catalog',
    categories,
    latestRecipes,
    favoriteRecipes,
    recipeStats,
    pagination: {
      basePath: '/',
      query: '',
      page: Math.min(page, totalPages),
      totalPages,
    },
  });
});

// Search & filterable catalog
app.get('/recipes', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const platform = String(req.query.platform || '').trim();
  const favoriteOnly = req.query.fav === '1';
  const page = getPage(req.query.page);
  const query = buildPaginationQuery({ q, category, platform, favoriteOnly });

  const [recipes, categories, total] = await Promise.all([
    repo.listRecipes({ q, category, platform, favoriteOnly, limit: CATALOG_PAGE_SIZE, offset: (page - 1) * CATALOG_PAGE_SIZE }),
    repo.listCategories(),
    repo.countRecipes({ q, category, platform, favoriteOnly }),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));

  res.render('catalog', {
    pageTitle: q ? `Search: ${q} — My Shorts Kitchen` : 'All Recipes — My Shorts Kitchen',
    recipes,
    categories,
    filters: { q, category, platform, favoriteOnly },
    pagination: {
      basePath: '/recipes',
      query,
      page: Math.min(page, totalPages),
      totalPages,
      total,
    },
  });
});

// Recipe detail page (supports server-side ?scale=1|2|3 and ?embed=1 for zero-JS browsers)
app.get('/recipes/:slug', async (req, res) => {
  const recipe = await repo.getRecipeBySlug(req.params.slug);
  if (!recipe) {
    return res.status(404).render('not-found', {
      pageTitle: 'Recipe Not Found — My Shorts Kitchen',
    });
  }

  const rawScale = Number(req.query.scale);
  const scale = [1, 2, 3].includes(rawScale) ? rawScale : 1;
  const showEmbed = req.query.embed === '1';

  const ingredientGroups = groupIngredients(recipe.ingredients, scale);
  const stepGroups = groupSteps(recipe.steps_text);

  res.render('recipe', {
    pageTitle: `${recipe.title} — My Shorts Kitchen`,
    recipe,
    scale,
    showEmbed,
    ingredientGroups,
    stepGroups,
  });
});

// Personal Admin Dashboard
app.get('/admin', requireAdminAuth, async (req, res) => {
  const q = String(req.query.q || '').trim();
  const recipes = await repo.listRecipes({ q, limit: 200 });
  res.render('admin-list', {
    pageTitle: 'Manage Recipes — My Shorts Kitchen',
    recipes,
    q,
  });
});

app.get('/admin/new', requireAdminAuth, (_req, res) => {
  res.render('admin-form', {
    pageTitle: 'Add Recipe — My Shorts Kitchen',
    mode: 'create',
    error: '',
    form: {
      title: '',
      summary: '',
      category: 'Dinner',
      source_url: '',
      thumbnail_url: '',
      prep_minutes: 10,
      cook_minutes: 15,
      servings: 2,
      ingredients_text: '',
      steps_text: '',
      notes: '',
      is_favorite: false,
    },
  });
});

app.post('/admin/new', requireAdminAuth, async (req, res) => {
  try {
    const created = await repo.createRecipe(req.body);
    return res.redirect(`/recipes/${created.slug}`);
  } catch (err) {
    return res.status(400).render('admin-form', {
      pageTitle: 'Add Recipe — My Shorts Kitchen',
      mode: 'create',
      error: err.message || 'Could not save recipe.',
      form: {
        ...req.body,
        is_favorite: Boolean(req.body.is_favorite),
      },
    });
  }
});

app.get('/admin/:id/edit', requireAdminAuth, async (req, res) => {
  const recipe = await repo.getRecipeById(req.params.id);
  if (!recipe) {
    return res.status(404).render('not-found', {
      pageTitle: 'Recipe Not Found — My Shorts Kitchen',
    });
  }

  res.render('admin-form', {
    pageTitle: `Edit ${recipe.title} — My Shorts Kitchen`,
    mode: 'edit',
    recipeId: recipe.id,
    error: '',
    form: {
      ...recipe,
      ingredients_text: formatIngredientsForTextarea(recipe.ingredients),
      is_favorite: Boolean(recipe.is_favorite),
    },
  });
});

app.post('/admin/:id/edit', requireAdminAuth, async (req, res) => {
  try {
    const updated = await repo.updateRecipe(req.params.id, req.body);
    return res.redirect(`/recipes/${updated.slug}`);
  } catch (err) {
    return res.status(400).render('admin-form', {
      pageTitle: 'Edit Recipe — My Shorts Kitchen',
      mode: 'edit',
      recipeId: req.params.id,
      error: err.message || 'Could not update recipe.',
      form: {
        ...req.body,
        is_favorite: Boolean(req.body.is_favorite),
      },
    });
  }
});

app.post('/admin/:id/favorite', requireAdminAuth, async (req, res) => {
  await repo.toggleFavorite(req.params.id);
  const nextPath = auth.getSafeNextUrl(req.body.redirect, '/admin');
  return res.redirect(nextPath);
});

app.post('/admin/:id/delete', requireAdminAuth, async (req, res) => {
  await repo.deleteRecipe(req.params.id);
  return res.redirect('/admin');
});

app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).send('Something went wrong. Please check server logs.');
});

if (require.main === module) {
  ensureSchema()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`Recipe catalog listening on http://localhost:${PORT} (Supabase Postgres)`);
      });
    })
    .catch((err) => {
      console.error('Failed to initialize database schema:', err.message);
      process.exit(1);
    });
}

module.exports = app;
