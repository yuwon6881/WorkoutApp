/// "87.5 kg" as its number and its unit, so a screen can set the number large and the unit small. A
/// value in words ("Bodyweight", "75%") has no unit to set apart and comes back whole.
export function splitFigure(value: string): { figure: string; unit: string | null } {
  const [, figure, unit] = /^([+−-]?\d[\d.,–-]*)\s+([^\d\s]\S*)$/.exec(value) ?? [];
  return figure && unit ? { figure, unit } : { figure: value, unit: null };
}
