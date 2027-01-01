import type { Exercise } from '../types';

/// Exercise library search. Names are written many ways ("Pull-Up", "Pull up", "Pullup"), so a
/// plain substring test misses movements the user is plainly asking for. Matching is therefore
/// by word: each query word must land on a word, on two neighbouring words run together
/// ("pull" + "up" = "pullup"), or on a plural of either, and a query with no hit at all gets one
/// pass that forgives a single typo.

type SearchFields = Pick<Exercise, 'name' | 'aliases' | 'equipment' | 'muscle' | 'secondaryMuscles' | 'movementPattern'>;

export type ExerciseSearchIndex = { name: Terms; alias: Terms; other: Terms };
type Terms = { words: string[]; joined: string[] };

export function normalizeSearchText(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function termsOf(text: string): Terms {
  const words = normalizeSearchText(text).split(' ').filter(Boolean);
  // Joined neighbours only ever match by prefix, so "lup" cannot be found inside "pull up".
  const joined = words.slice(1).map((word, index) => words[index] + word);
  // A written plural is also listed by its singular, so "calf" finds Calves as "calves" finds Calf.
  const singulars = words.flatMap(word => singularForms(word)).filter(form => form.length >= 3 && !words.includes(form));
  return { words: [...words, ...singulars], joined };
}

export function buildExerciseSearchIndex(exercise: SearchFields): ExerciseSearchIndex {
  return {
    name: termsOf(exercise.name),
    alias: exercise.aliases.map(termsOf).reduce<Terms>((combined, alias) => ({
      words: [...combined.words, ...alias.words],
      joined: [...combined.joined, ...alias.joined]
    }), { words: [], joined: [] }),
    other: termsOf([exercise.equipment, exercise.muscle, ...(exercise.secondaryMuscles ?? []), exercise.movementPattern ?? ''].join(' '))
  };
}

const built = new WeakMap<SearchFields, ExerciseSearchIndex>();

/// An exercise's index, built the first time it is searched and kept with the library it came from.
function searchIndexOf(exercise: SearchFields): ExerciseSearchIndex {
  let index = built.get(exercise);
  if (!index) built.set(exercise, index = buildExerciseSearchIndex(exercise));
  return index;
}

/// The singulars a plural may stand for, most specific first: "flies" is "fly", "calves" is
/// "calf", "presses" is "press", and a plain "-s" is dropped ("ups" is "up").
function singularForms(token: string): string[] {
  if (token.length <= 2 || !token.endsWith('s') || token.endsWith('ss')) return [];
  const forms: string[] = [];
  if (token.length > 4 && token.endsWith('ies')) forms.push(`${token.slice(0, -3)}y`);
  if (token.length > 4 && token.endsWith('ves')) forms.push(`${token.slice(0, -3)}f`);
  if (token.length > 3 && token.endsWith('es')) forms.push(token.slice(0, -2));
  forms.push(token.slice(0, -1));
  return forms;
}

/// One substitution, insertion, deletion, or swap of two neighbouring letters.
function withinOneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return true;
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

function termMatches(terms: Terms, token: string, forgiving: boolean) {
  const hit = (form: string) => terms.words.some(word => form.length < 3 ? word === form : word.includes(form))
    || terms.joined.some(term => term.startsWith(form))
    || forgiving && form.length >= 5 && [...terms.words, ...terms.joined].some(term => withinOneEdit(form, term.slice(0, form.length))
      || withinOneEdit(form, term.slice(0, form.length + 1)));
  if (hit(token)) return true;
  // A plural ("ups") falls back to its singular; a short singular must be a whole word so that
  // "abs" does not start matching every word containing "ab".
  return singularForms(token).some(root => root.length < 3 ? terms.words.includes(root) : hit(root));
}

/// Lower is better; undefined is no match. A hit in the name beats one in an alias, which beats
/// one in equipment or muscle, so searching "press" lists presses before exercises merely worked
/// by the same muscle.
export function exerciseSearchScore(index: ExerciseSearchIndex, query: string, forgiving = false): number | undefined {
  const tokens = normalizeSearchText(query).split(' ').filter(Boolean);
  if (!tokens.length) return query.trim() ? undefined : 0;
  // Longer neighbouring words can also be written as one word, as in "pulldown".
  const readings = [tokens];
  for (let index = 1; index < tokens.length; index++) {
    const left = tokens[index - 1];
    const right = tokens[index];
    if (left.length >= 3 && right.length >= 3)
      readings.push([...tokens.slice(0, index - 1), left + right, ...tokens.slice(index + 1)]);
  }
  const scores = readings.flatMap(reading => scoreTokens(index, reading, forgiving) ?? []);
  return scores.length ? Math.min(...scores) : undefined;
}

function scoreTokens(index: ExerciseSearchIndex, tokens: string[], forgiving: boolean): number | undefined {
  let score = 0;
  for (const token of tokens) {
    if (termMatches(index.name, token, forgiving)) {
      const forms = [token, ...singularForms(token)];
      const leading = forms.some(form => index.name.words[0]?.startsWith(form) || index.name.joined[0]?.startsWith(form));
      score += leading ? 0 : 1;
    } else if (termMatches(index.alias, token, forgiving)) score += 2;
    else if (termMatches(index.other, token, forgiving)) score += 3;
    else return undefined;
  }
  return score;
}

/// Scores every exercise for a query. When nothing matches exactly the typo-forgiving pass runs,
/// so a misspelling still finds something while a correct query never returns near-misses.
export function searchExerciseScores(indexes: Map<string, ExerciseSearchIndex>, query: string): Map<string, number> {
  const scores = new Map<string, number>();
  const compound = normalizeSearchText(query).match(/^([\p{L}]{3,}) (ups?|u)$/u);
  // Treat the short ending in a lift such as "chin up" as part of the movement name.
  // Splitting it lets unrelated names or equipment match each half independently.
  const search = compound ? compound[1] + compound[2] : query;
  const run = (forgiving: boolean) => {
    for (const [id, index] of indexes) {
      const score = exerciseSearchScore(index, search, forgiving);
      if (score !== undefined) scores.set(id, score);
    }
  };
  run(false);
  if (!scores.size && normalizeSearchText(query)) run(true);
  return scores;
}

/// Every exercise's score for what was typed. With nothing typed they all match, and no index is built:
/// the library opens without reading every word of it first.
export function searchLibrary(exercises: readonly (SearchFields & { id: string })[], query: string): Map<string, number> {
  if (!query.trim()) return new Map(exercises.map(exercise => [exercise.id, 0]));
  return searchExerciseScores(new Map(exercises.map(exercise => [exercise.id, searchIndexOf(exercise)])), query);
}
