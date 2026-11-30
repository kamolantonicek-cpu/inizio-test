export function isAllowedOrigin(origin, requestUrl, env = {}) {
  if (!origin || origin === new URL(requestUrl).origin) return true;
  if (env.ALLOWED_ORIGINS) {
    return String(env.ALLOWED_ORIGINS).split(',').map((value) => value.trim()).includes(origin);
  }
  return /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\.github\.io$/i.test(origin);
}

export function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
