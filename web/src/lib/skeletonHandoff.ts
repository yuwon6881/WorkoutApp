import { useLayoutEffect } from 'react';

/// A page placeholder marks the page as it leaves, so the content that takes its place fades in where
/// the placeholder was (motion.css) instead of rising as a page opened with its content ready does.
/// Drawing a card at full strength, dropping it and raising it again read as a flicker. The mark goes
/// before the first paint of the content and lasts until another page is opened.
export function useSkeletonHandoff() {
  useLayoutEffect(() => () => { document.documentElement.dataset.fromSkeleton = ''; }, []);
}

export function endSkeletonHandoff() {
  delete document.documentElement.dataset.fromSkeleton;
}
