/// The body map's frame and outline, apart from its plates: small enough for a page placeholder to draw
/// before the map's own code has arrived.
export const BODY_MAP_VIEW_BOX = '0 0 200 420';

/**
 * Reflects a left-side path about the figure's centre line. Only absolute commands with plain x/y
 * pairs are used in these files, so mirroring is a negation of each x.
 */
export function mirror(path: string): string {
  return path.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g,
    (_, x: string, y: string) => `${200 - Number(x)} ${y}`);
}

/// Left-side plates joined with their mirror images, one subpath each.
export function pair(...paths: string[]): string {
  return paths.flatMap(path => [path, mirror(path)]).join(' ');
}

/// The whole body's outline, shared by both views and drawn under their plates.
export const SILHOUETTE = pair(
  'M100 7 C90 7 84 16 84 28 C84 40 87 50 91 55 L91 62 C87 68 79 73 68 75 C57 73 47 78 42 89 C38 99 38 112 42 125 C39 140 38 156 39 172 C35 186 31 206 29 228 C25 238 25 252 29 259 C33 264 40 262 42 256 C45 251 47 246 47 242 C47 238 44 232 43 228 C49 216 56 200 58 186 C59 180 58 175 57 170 C61 158 64 142 65 126 C67 142 72 160 75 176 C71 186 66 198 63 214 C60 234 62 264 70 296 C69 304 70 312 72 318 C64 332 61 350 63 366 C65 376 69 384 73 389 C70 396 66 404 67 410 C69 416 93 416 94 409 C94 402 90 395 88 389 C93 378 97 362 96 346 C95 334 92 324 90 318 C93 312 94 304 93 297 C96 286 99 250 100 216 Z'
);
