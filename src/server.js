const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { getDb } = require('./db');
const repo = require('./recipeRepo');
const {
  formatIngredientsForTextarea,
  groupIngredients,
  parseSteps,
} = require('./recipeHelpers');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1d' }));

function requireAdminAuth(req, res, next) {
  if (!ADMIN_PASSWORD) {
    return next();
  }

  const header = req.headers.authorization || '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colonIdx = decoded.indexOf(':');
    const pass = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : '';
    const expected = Buffer.from(ADMIN_PASSWORD, 'utf8');
    const provided = Buffer.from(pass, 'utf8');
    if (expected.length === provided.length && crypto.timingSafeEqual(expected, provided)) {
      return next();
    }
  }

  res.setHeader('WWW-Authenticate', 'Basic realm="Recipe Catalog Admin"');
  return res.status(401).send('Authentication required.');
}

app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.adminProtected = Boolean(ADMIN_PASSWORD);
  next();
});

app.get('/health', (_req, res) => {
  getDb();
  res.json({ ok: true });
});

// Homepage: Dr. Vegan-inspired editorial showcase
app.get('/', (req, res) => {
  const categories = repo.listCategories();
  const latestRecipes = repo.listRecipes({ limit: 9 });
  const favoriteRecipes = repo.listRecipes({ favoriteOnly: true, limit: 4 });

  res.render('home', {
    pageTitle: 'My Shorts Kitchen — Personal Recipe Catalog',
    categories,
    latestRecipes,
    favoriteRecipes,
  });
});

// Search & filterable catalog
app.get('/recipes', (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const platform = String(req.query.platform || '').trim();
  const favoriteOnly = req.query.fav === '1';

  const recipes = repo.listRecipes({ q, category, platform, favoriteOnly, limit: 100 });
  const categories = repo.listCategories();

  res.render('catalog', {
    pageTitle: q ? `Search: ${q} — My Shorts Kitchen` : 'All Recipes — My Shorts Kitchen',
    recipes,
    categories,
    filters: { q, category, platform, favoriteOnly },
  });
});

// Recipe detail page (supports server-side ?scale=1|2|3 and ?embed=1 for zero-JS browsers)
app.get('/recipes/:slug', (req, res) => {
  const recipe = repo.getRecipeBySlug(req.params.slug);
  if (!recipe) {
    return res.status(404).render('not-found', {
      pageTitle: 'Recipe Not Found — My Shorts Kitchen',
    });
  }

  const rawScale = Number(req.query.scale);
  const scale = [1, 2, 3].includes(rawScale) ? rawScale : 1;
  const showEmbed = req.query.embed === '1';

  const ingredientGroups = groupIngredients(recipe.ingredients, scale);
  const steps = parseSteps(recipe.steps_text);

  res.render('recipe', {
    pageTitle: `${recipe.title} — My Shorts Kitchen`,
    recipe,
    scale,
    showEmbed,
    ingredientGroups,
    steps,
  });
});

// Personal Admin Dashboard
app.get('/admin', requireAdminAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const recipes = repo.listRecipes({ q, limit: 200 });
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

app.post('/admin/new', requireAdminAuth, (req, res) => {
  try {
    const created = repo.createRecipe(req.body);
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

app.get('/admin/:id/edit', requireAdminAuth, (req, res) => {
  const recipe = repo.getRecipeById(req.params.id);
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

app.post('/admin/:id/edit', requireAdminAuth, (req, res) => {
  try {
    const updated = repo.updateRecipe(req.params.id, req.body);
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

app.post('/admin/:id/favorite', requireAdminAuth, (req, res) => {
  repo.toggleFavorite(req.params.id);
  const nextPath = typeof req.body.redirect === 'string' && req.body.redirect.startsWith('/') && !req.body.redirect.startsWith('//')
    ? req.body.redirect
    : '/admin';
  return res.redirect(nextPath);
});

app.post('/admin/:id/delete', requireAdminAuth, (req, res) => {
  repo.deleteRecipe(req.params.id);
  return res.redirect('/admin');
});

if (require.main === module) {
  getDb();
  app.listen(PORT, () => {
    console.log(`Recipe catalog listening on http://localhost:${PORT}`);
  });
}

module.exports = app;
