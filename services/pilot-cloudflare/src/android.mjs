export async function downloadAndroid(request, assets, hash) {
  const url = new URL(request.url);
  const asset = (name) => assets.fetch(new Request(new URL('/_android/' + hash + '/' + name, url)));
  const manifest = await asset('release.json');
  if (!manifest.ok) return new Response(null, { status: 404 });
  const { parts, bytes } = await manifest.json();
  if (!Number.isSafeInteger(parts) || parts < 1 || parts > 20 || !Number.isSafeInteger(bytes) || bytes <= 0)
    throw Error('Invalid APK manifest');
  const headers = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': 'attachment; filename="Rencash.apk"',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=86400, immutable',
    ETag: '"' + hash + '"',
  };
  if (request.method === 'HEAD') return new Response(null, { headers });
  const { readable, writable } = new FixedLengthStream(bytes);
  async function send() {
    for (let i = 0; i < parts; i++) {
      const part = await asset(i + '.bin');
      if (!part.ok || !part.body) throw Error('Missing APK segment');
      await part.body.pipeTo(writable, { preventClose: i < parts - 1 });
    }
  }
  void send().catch(() => writable.abort().catch(() => {}));
  return new Response(readable, { headers });
}
