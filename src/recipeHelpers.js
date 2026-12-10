const FRACTION_MAP = {
  '½': 0.5,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 0.25,
  '¾': 0.75,
  '⅛': 0.125,
};

function slugify(text) {
  const base = String(text || 'recipe')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'recipe';
}

function parseNumericToken(token) {
  if (!token) return null;
  let normalized = token.trim();
  for (const [char, val] of Object.entries(FRACTION_MAP)) {
    if (normalized === char) return val;
    if (normalized.endsWith(char)) {
      const whole = parseFloat(normalized.slice(0, -1));
      if (!Number.isNaN(whole)) return whole + val;
    }
  }

  // Mixed number like "1 1/2"
  const mixedMatch = normalized.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixedMatch) {
    const den = Number(mixedMatch[3]);
    if (den !== 0) return Number(mixedMatch[1]) + Number(mixedMatch[2]) / den;
  }

  // Fraction like "1/2"
  const fracMatch = normalized.match(/^(\d+)\/(\d+)$/);
  if (fracMatch) {
    const den = Number(fracMatch[2]);
    if (den !== 0) return Number(fracMatch[1]) / den;
  }

  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    return Number(normalized);
  }
  return null;
}

const KNOWN_UNITS = new Set([
  'g', 'kg', 'mg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'cups', 'oz', 'lb', 'lbs',
  'clove', 'cloves', 'piece', 'pieces', 'slice', 'slices', 'pinch', 'can', 'cans',
  'bunch', 'bunches', 'sprig', 'sprigs', 'handful', 'stalk', 'stalks', 'head', 'heads',
  'sdm', 'sdt', 'siung', 'buah', 'butir', 'lembar', 'batang', 'gram', 'liter',
]);

/**
 * Parses textarea lines into structured ingredient objects.
 * Supports:
 *   ## For the Sauce
 *   2 | tbsp | soy sauce
 *   2 tbsp soy sauce
 *   1/2 cup water
 *   Salt to taste
 */
function parseIngredientsText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const result = [];
  let currentGroup = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('##')) {
      currentGroup = trimmed.replace(/^#+\s*/, '').trim();
      continue;
    }

    if (trimmed.endsWith(':') && !/\d/.test(trimmed)) {
      currentGroup = trimmed.slice(0, -1).trim();
      continue;
    }

    // Pipe format: quantity | unit | item
    if (trimmed.includes('|')) {
      const parts = trimmed.split('|').map((p) => p.trim());
      const qty = parseNumericToken(parts[0]);
      const unit = parts[1] || '';
      const item = parts.slice(2).join(' ') || parts[1] || parts[0];
      result.push({
        group_name: currentGroup,
        quantity: qty,
        unit: parts.length >= 3 ? unit : '',
        item: parts.length >= 3 ? item : (parts[1] || trimmed),
        raw_line: trimmed.replace(/\s*\|\s*/g, ' ').trim(),
      });
      continue;
    }

    // Natural line format: "1 1/2 cups flour" or "2 tbsp olive oil" or "3 garlic cloves"
    const match = trimmed.match(/^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?|[½⅓⅔¼¾⅛]|\d+[½⅓⅔¼¾⅛])\s+(.+)$/);
    if (match) {
      const qty = parseNumericToken(match[1]);
      const rest = match[2].trim();
      const firstSpace = rest.indexOf(' ');
      if (firstSpace > 0) {
        const maybeUnit = rest.slice(0, firstSpace).toLowerCase().replace(/[.,]$/, '');
        if (KNOWN_UNITS.has(maybeUnit)) {
          result.push({
            group_name: currentGroup,
            quantity: qty,
            unit: rest.slice(0, firstSpace),
            item: rest.slice(firstSpace + 1).trim(),
            raw_line: trimmed,
          });
          continue;
        }
      }
      result.push({
        group_name: currentGroup,
        quantity: qty,
        unit: '',
        item: rest,
        raw_line: trimmed,
      });
      continue;
    }

    result.push({
      group_name: currentGroup,
      quantity: null,
      unit: '',
      item: trimmed,
      raw_line: trimmed,
    });
  }

  return result;
}

function formatIngredientsForTextarea(rows) {
  if (!rows || rows.length === 0) return '';
  const out = [];
  let lastGroup = '';

  for (const row of rows) {
    const group = row.group_name || '';
    if (group && group !== lastGroup) {
      if (out.length > 0) out.push('');
      out.push(`## ${group}`);
      lastGroup = group;
    }
    out.push(row.raw_line);
  }
  return out.join('\n');
}

function formatQuantity(num) {
  if (num === null || num === undefined || Number.isNaN(num)) return '';
  const rounded = Math.round(num * 100) / 100;
  const whole = Math.floor(rounded);
  const frac = rounded - whole;

  const niceFracs = [
    [0.25, '1/4'],
    [0.33, '1/3'],
    [0.5, '1/2'],
    [0.67, '2/3'],
    [0.75, '3/4'],
  ];

  for (const [target, label] of niceFracs) {
    if (Math.abs(frac - target) < 0.03) {
      return whole > 0 ? `${whole} ${label}` : label;
    }
  }

  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function groupIngredients(rows, scale = 1) {
  const groups = [];
  const byName = new Map();

  for (const row of rows) {
    const name = row.group_name || '';
    if (!byName.has(name)) {
      const entry = { name, items: [] };
      byName.set(name, entry);
      groups.push(entry);
    }
    const scaledQty = row.quantity !== null && row.quantity !== undefined ? row.quantity * scale : null;
    byName.get(name).items.push({
      ...row,
      scaledQuantityText: formatQuantity(scaledQty),
    });
  }

  return groups;
}

function parseSteps(stepsText) {
  return String(stepsText || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d+[\).\s-]+/, '').trim())
    .filter(Boolean);
}

function groupSteps(stepsText) {
  const groups = [];
  const byName = new Map();
  let currentGroup = '';

  for (const line of String(stepsText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('##')) {
      currentGroup = trimmed.replace(/^#+\s*/, '').trim();
      continue;
    }

    const step = trimmed.replace(/^\d+[\).\s-]+/, '').trim();
    if (!step) continue;

    if (!byName.has(currentGroup)) {
      const entry = { name: currentGroup, items: [] };
      byName.set(currentGroup, entry);
      groups.push(entry);
    }
    byName.get(currentGroup).items.push(step);
  }

  return groups;
}

module.exports = {
  slugify,
  parseIngredientsText,
  formatIngredientsForTextarea,
  groupIngredients,
  parseSteps,
  groupSteps,
};
