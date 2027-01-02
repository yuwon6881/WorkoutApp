/// Whether a message let go of `dx` pixels to one side is swiped away: far enough, unless the finger was
/// bringing it back, or a quick flick that had set off that way. `velocity` is in px per ms.
export function shouldDismiss(dx: number, velocity: number): boolean {
  const travel = Math.abs(dx);
  const outward = velocity * Math.sign(dx);
  return travel >= 64 ? outward > -.3 : travel >= 12 && outward >= .5;
}
