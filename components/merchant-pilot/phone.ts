export function normalizeColombianMobile(input: string): string | null {
  const compact = input.replace(/[\s().-]/g, '');
  const mobile = /^(?:\+57|0057|57)?(3\d{9})$/.exec(compact)?.[1];
  return mobile ? `+57${mobile}` : null;
}
