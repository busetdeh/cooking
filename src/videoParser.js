/**
 * Parses YouTube Shorts and Facebook Shorts/Reels URLs into safe embed and fallback metadata.
 */

function parseVideoUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) {
    return {
      platform: 'other',
      videoId: '',
      embedUrl: '',
      thumbnailUrl: '',
      canonicalUrl: '',
    };
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return {
      platform: 'other',
      videoId: '',
      embedUrl: '',
      thumbnailUrl: '',
      canonicalUrl: '',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      platform: 'other',
      videoId: '',
      embedUrl: '',
      thumbnailUrl: '',
      canonicalUrl: '',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');

  // YouTube (Shorts, youtu.be, watch?v=, embed/)
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
    const videoId = extractYouTubeId(parsed, host);
    if (videoId) {
      return {
        platform: 'youtube',
        videoId,
        embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?rel=0`,
        thumbnailUrl: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`,
        canonicalUrl: `https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`,
      };
    }
  }

  // Facebook Shorts / Reels / Watch
  if (host === 'facebook.com' || host === 'fb.watch' || host === 'web.facebook.com') {
    const cleanUrl = parsed.toString();
    const reelMatch = parsed.pathname.match(/\/reel\/(\d+)/i) || parsed.pathname.match(/\/videos\/(\d+)/i);
    const videoId = reelMatch ? reelMatch[1] : (parsed.searchParams.get('v') || '');
    return {
      platform: 'facebook',
      videoId,
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(cleanUrl)}&show_text=false&width=360`,
      thumbnailUrl: '',
      canonicalUrl: cleanUrl,
    };
  }

  return {
    platform: 'other',
    videoId: '',
    embedUrl: '',
    thumbnailUrl: '',
    canonicalUrl: parsed.toString(),
  };
}

function extractYouTubeId(parsed, host) {
  if (host === 'youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0];
    return sanitizeId(seg);
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') {
    return sanitizeId(parts[1]);
  }

  const v = parsed.searchParams.get('v');
  return sanitizeId(v);
}

function sanitizeId(id) {
  if (!id) return '';
  const match = String(id).match(/^[A-Za-z0-9_-]{6,20}$/);
  return match ? match[0] : '';
}

module.exports = {
  parseVideoUrl,
};
