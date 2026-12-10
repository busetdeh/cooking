/**
 * Strict server-side HTML sanitizer and conversion helpers for WYSIWYG fields.
 * Zero external dependencies and safe against XSS.
 */

const ALLOWED_TAGS = new Set([
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'h3', 'h4', 'div',
]);

const STRIP_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'noscript']);

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const num = Number(code);
      return Number.isFinite(num) && num > 0 && num < 0x10ffff ? String.fromCharCode(num) : '';
    });
}

function containsHtmlTags(str) {
  return /<\/?[a-z][a-z0-9]*\b[^>]*>/i.test(String(str || ''));
}

/**
 * Strips all attributes from allowed tags and removes disallowed tags completely.
 * Dangerous container tags (<script>, <style>, <iframe>, etc.) have their inner text stripped too.
 */
function sanitizeWysiwygHtml(raw) {
  let input = String(raw || '').trim();
  if (!input) return '';

  // Remove HTML comments
  input = input.replace(/<!--[\s\S]*?-->/g, '');

  // Strip dangerous tags along with their contents
  for (const tag of STRIP_CONTENT_TAGS) {
    const blockRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    input = input.replace(blockRe, '').replace(selfRe, '');
  }

  // Keep only allowlisted tags with zero attributes
  const out = input.replace(/<\/?([a-z0-9]+)\b[^>]*>/gi, (full, rawName) => {
    const name = rawName.toLowerCase();
    if (!ALLOWED_TAGS.has(name)) {
      return '';
    }
    const isClosing = full.startsWith('</');
    if (name === 'br') {
      return isClosing ? '' : '<br>';
    }
    const normalized = name === 'div' ? 'p' : name;
    return isClosing ? `</${normalized}>` : `<${normalized}>`;
  });

  return out.trim();
}

function stripTagsToPlainText(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h3|h4|ul|ol)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * Converts WYSIWYG HTML into lines suitable for ingredient parsing:
 * <h3>Sauce</h3> -> "## Sauce"
 * <li>2 tbsp oil</li> -> "2 tbsp oil"
 */
function htmlToIngredientLines(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  if (!containsHtmlTags(input)) return input;

  let text = input
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  text = text.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_m, inner) => {
    const title = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return title ? `\n## ${title}\n` : '\n';
  });

  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(li|p|div|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(text)
    .replace(/\u00a0/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

function plainTextToListHtml(text, listTag = 'ul') {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  return `<${listTag}>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</${listTag}>`;
}

function plainTextToParagraphHtml(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  return lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('');
}

module.exports = {
  escapeHtml,
  containsHtmlTags,
  sanitizeWysiwygHtml,
  stripTagsToPlainText,
  htmlToIngredientLines,
  plainTextToListHtml,
  plainTextToParagraphHtml,
};
