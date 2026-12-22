const manifestHeaders = new Set([
  'accept', 'expo-platform', 'expo-protocol-version', 'expo-expect-signature',
  'expo-runtime-version', 'expo-current-update-id', 'expo-embedded-update-id',
  'expo-json-error', 'if-none-match', 'if-modified-since', 'user-agent',
]);
const excludedResponseHeaders = [
  'content-encoding', 'content-length', 'connection', 'keep-alive',
  'proxy-authenticate', 'trailer', 'transfer-encoding', 'upgrade', 'set-cookie',
];

export function withExpoMetro(applicationFetch, configuredPort) {
  if (!configuredPort) return applicationFetch;
  const port = Number(configuredPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new TypeError('Invalid Expo Metro port');
  const upstream = `http://127.0.0.1:${port}`;

  async function proxy(request, url) {
    const headers = new Headers();
    for (const [name, value] of request.headers) {
      if (manifestHeaders.has(name)) headers.set(name, value);
    }
    try {
      const response = await fetch(upstream + url.pathname + url.search, {
        method: request.method,
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(90_000),
      });
      const resultHeaders = new Headers(response.headers);
      for (const name of excludedResponseHeaders) resultHeaders.delete(name);
      resultHeaders.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, headers: resultHeaders });
    } catch {
      return new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } });
    }
  }

  return async request => {
    if (!['GET', 'HEAD'].includes(request.method)) return applicationFetch(request);
    const url = new URL(request.url);
    const platform = request.headers.get('expo-platform') || url.searchParams.get('platform');
    const { pathname } = url;
    if (/^\/(?:v1|integrations)(?:\/|$)/.test(pathname)) return applicationFetch(request);
    if ((pathname === '/' && ['android', 'ios'].includes(platform)) || pathname === '/_expo/open' || /\.(?:bundle|map)$/.test(pathname)) {
      return proxy(request, url);
    }

    const response = await applicationFetch(request);
    if (response.status === 404 && pathname.startsWith('/assets/')) return proxy(request, url);
    return response;
  };
}
