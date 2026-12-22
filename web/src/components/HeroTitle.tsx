/** Names past this length, or holding a word this long, no longer fit beside the figure at the full size. */
const LONG_NAME = 22;
const LONG_WORD = /\S{11,}/;

/** The workout's name on the Overview card. A long one steps down instead of breaking inside a word. */
export function HeroTitle({ name }: { name: string }) {
  const long = name.length > LONG_NAME || LONG_WORD.test(name);
  return <h2 className={long ? 'hero-title long' : 'hero-title'}>{name}</h2>;
}
