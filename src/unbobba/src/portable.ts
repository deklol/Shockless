// File names that work on every OS Unbobba runs on. Keystone builds so far are clean, but member and
// script names come from the client, so each import checks them: Windows rejects <>:"/\|?* and control
// characters, names ending in a dot or space, and device names (CON, NUL, COM1, ...); macOS and
// Windows can't hold two names that differ only in case, which Linux can.

const ILLEGAL = /[<>:"|?*\\\x00-\x1f]/;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** Why one path segment isn't portable, or null. */
export function segmentProblem(name: string): string | null {
  if (!name) return 'empty name';
  if (ILLEGAL.test(name)) return 'character not allowed on Windows';
  if (/[. ]$/.test(name)) return 'ends in a dot or space (Windows drops it)';
  if (DEVICE.test(name)) return 'Windows device name';
  if (Buffer.byteLength(name) > 255) return 'longer than 255 bytes';
  return null;
}

/**
 * Problems with a set of '/'-separated relative paths that will be written side by side:
 * non-portable segments, and paths that collide when case is ignored.
 */
export function portabilityProblems(paths: Iterable<string>): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const p of paths) {
    for (const seg of p.split('/')) {
      const why = segmentProblem(seg);
      if (why) out.push(`${p}: ${why}`);
    }
    const k = p.toLowerCase();
    const prev = seen.get(k);
    if (prev !== undefined && prev !== p) out.push(`${p}: same name as ${prev} on case-insensitive filesystems`);
    else if (prev === p) out.push(`${p}: written twice`);
    seen.set(k, p);
  }
  return out;
}
