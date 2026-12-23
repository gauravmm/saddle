import { parentRemotePath } from './remoteFiles';
export function resolveRemoteMarkdownPath(markdownPath: string, target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return null;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) return null;

  const pathOnly = trimmed.split(/[?#]/, 1)[0];
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    decoded = pathOnly;
  }
  const combined = decoded.startsWith('/')
    ? decoded
    : `${parentRemotePath(markdownPath)}/${decoded}`;
  const segments: string[] = [];
  for (const segment of combined.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join('/')}`;
}
