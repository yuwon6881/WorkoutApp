/// Geometry for the page fast-scroll thumb on touch screens. The app draws edge to edge, so the
/// browser's own overlay scrollbar starts under the status bar and the sticky top bar; on a long
/// page its thumb is a few pixels tall and sits entirely there at the top of the page. The app's
/// thumb runs only between the top bar and the dock, and never shrinks below a grabbable size.

export type ScrollTrack = { top: number; bottom: number };
export type ScrollMetrics = { scrollTop: number; scrollHeight: number; viewportHeight: number };
export type ThumbGeometry = { top: number; height: number };

/// Shortest thumb drawn; anything smaller is hard to see and to catch with a finger.
export const MIN_THUMB_HEIGHT = 48;

/// Where the thumb sits, or null when the page does not scroll or the track has no room.
export function thumbGeometry(metrics: ScrollMetrics, track: ScrollTrack): ThumbGeometry | null {
  const range = metrics.scrollHeight - metrics.viewportHeight;
  const length = track.bottom - track.top;
  if (range <= 1 || length < MIN_THUMB_HEIGHT || metrics.scrollHeight <= 0) return null;
  const height = Math.min(length, Math.max(MIN_THUMB_HEIGHT, length * (metrics.viewportHeight / metrics.scrollHeight)));
  const progress = clamp(metrics.scrollTop / range, 0, 1);
  return { top: track.top + progress * (length - height), height };
}

/// The page offset that puts the thumb's top at `thumbTop` while it is dragged.
export function scrollTopForThumb(thumbTop: number, thumbHeight: number, metrics: ScrollMetrics, track: ScrollTrack): number {
  const range = Math.max(0, metrics.scrollHeight - metrics.viewportHeight);
  const travel = track.bottom - track.top - thumbHeight;
  if (travel <= 0) return 0;
  return clamp((thumbTop - track.top) / travel, 0, 1) * range;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
