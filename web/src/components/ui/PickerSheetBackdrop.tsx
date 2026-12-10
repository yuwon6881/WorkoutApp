import { useRef } from 'react';

/// Full-screen scrim behind a mobile option/menu sheet. Dismisses on `click` (not `pointerdown`)
/// and absorbs pointer events so releasing a tap over the trigger or another control underneath
/// never clicks through and reopens the sheet or activates controls behind it.
export function PickerSheetBackdrop({ onClose }: { onClose: () => void }) {
  const startedHere = useRef(false);
  return (
    <div
      className="picker-sheet-backdrop"
      aria-hidden="true"
      onPointerDown={e => {
        startedHere.current = e.target === e.currentTarget;
        e.stopPropagation();
      }}
      onPointerUp={e => {
        e.stopPropagation();
      }}
      onMouseDown={e => {
        e.stopPropagation();
      }}
      onClick={e => {
        e.preventDefault();
        e.stopPropagation();
        const allow = startedHere.current || e.detail === 0;
        startedHere.current = false;
        if (allow) onClose();
      }}
    />
  );
}
