const { loadLocalEnv } = require('./env');

loadLocalEnv();

const { getPool, ensureSchema, closePool } = require('./db');
const repo = require('./recipeRepo');

const SAMPLES = [
  {
    title: 'Crispy Smashed Garlic Potatoes',
    summary: 'Golden crispy edges with fluffy centers and a fast garlic herb drizzle.',
    category: 'Sides',
    source_url: 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    prep_minutes: 10,
    cook_minutes: 30,
    servings: 4,
    is_favorite: true,
    ingredients_text: [
      '## Potatoes',
      '700 g baby potatoes',
      '2 tbsp olive oil',
      '1 tsp salt',
      '',
      '## Garlic Herb Drizzle',
      '3 cloves garlic, minced',
      '2 tbsp chopped parsley',
      '1/2 tsp chili flakes',
    ].join('\n'),
    steps_text: [
      'Boil baby potatoes in salted water for 15 minutes until fork-tender.',
      'Drain well, place on a lined tray, and smash flat with the bottom of a glass.',
      'Brush with olive oil and roast at 220C for 25-30 minutes until crisp.',
      'Toss warm potatoes with minced garlic, parsley, and chili flakes.',
    ].join('\n'),
    notes: 'Works great in an air fryer at 200C for 15 minutes per batch.',
  },
  {
    title: '10-Minute Chili Garlic Noodles',
    summary: 'Silky noodles tossed in sizzling garlic chili oil and soy glaze.',
    category: 'Quick Meal',
    source_url: 'https://www.youtube.com/shorts/jNQXAC9IVRw',
    prep_minutes: 5,
    cook_minutes: 8,
    servings: 2,
    is_favorite: true,
    ingredients_text: [
      '200 g wheat noodles',
      '4 cloves garlic, finely chopped',
      '2 tbsp light soy sauce',
      '1 tbsp chili oil',
      '1 tsp toasted sesame oil',
      '2 stalks scallions, sliced',
    ].join('\n'),
    steps_text: [
      'Boil noodles according to package instructions and reserve 2 tbsp noodle water.',
      'Mix garlic, soy sauce, chili oil, sesame oil, and scallions in a heatproof bowl.',
      'Pour 2 tbsp hot oil or hot noodle water over the aromatics, then toss with drained noodles.',
    ].join('\n'),
    notes: 'Add pan-seared tofu or a soft-boiled egg on top for extra protein.',
  },
  {
    title: 'Creamy Roasted Red Pepper Pasta',
    summary: 'Velvety roasted pepper and garlic sauce blended in 5 minutes.',
    category: 'Pasta',
    source_url: 'https://www.facebook.com/reel/123456789012345',
    prep_minutes: 10,
    cook_minutes: 20,
    servings: 3,
    is_favorite: false,
    ingredients_text: [
      '## Pasta',
      '300 g rigatoni or penne',
      '',
      '## Blender Sauce',
      '2 roasted red bell peppers',
      '1/2 cup silken tofu or cream',
      '2 cloves garlic',
      '2 tbsp nutritional yeast or parmesan',
      'Salt and black pepper to taste',
    ].join('\n'),
    steps_text: [
      'Cook pasta in salted boiling water until al dente, saving 1/2 cup pasta water.',
      'Blend roasted red peppers, silken tofu, garlic, and seasoning until completely smooth.',
      'Simmer sauce with pasta and splashes of pasta water for 2 minutes until glossy.',
    ].join('\n'),
    notes: 'Jarred roasted red peppers make this a 15-minute weeknight dinner.',
  },
];

async function seedIfEmpty() {
  await ensureSchema();
  const pool = getPool();
  const existing = await pool.query('SELECT COUNT(*)::int AS count FROM recipes');
  const count = existing.rows[0].count;

  if (count > 0) {
    console.log(`Supabase Postgres already has ${count} recipe(s); skipping seed.`);
    return;
  }

  for (const sample of SAMPLES) {
    await repo.createRecipe(sample);
  }
  console.log(`Seeded ${SAMPLES.length} sample recipes into Supabase Postgres.`);
}

if (require.main === module) {
  seedIfEmpty()
    .then(() => closePool())
    .catch(async (err) => {
      console.error('Seed failed:', err.message);
      await closePool();
      process.exit(1);
    });
}

module.exports = { seedIfEmpty };
