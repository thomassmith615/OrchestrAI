/**
 * Search terms from a task written in plain language.
 *
 * A developer asking for a change describes it the way a user would ("custom
 * reports should have a quarterly interval"), not in the repository's own
 * identifiers. The words that matter are the distinctive ones; the ranker
 * weighs them by how rare they are across the repository, so this only has to
 * drop the words that never help.
 */

const STOP: ReadonlySet<string> = new Set(
  `a about above after again all also an and any are as at be because been before being below between both but by
can could did do does doing done down during each either else even every few for from further get gets got had has
have having he her here hers him his how however i if in into is it its itself just like make makes many may me
might more most much must my need needs new no nor not now of off on once one only or other our out over own please
same should show shows so some such than that the their them then there these they this those through to too under
until up upon us use used uses using very via want wants was way we well were what when where whether which while
who whom why will with within without would yet you your fix fixes add adds added change changes support supports
work works working instead currently already still should able`.split(/\s+/),
);

/** Lower-case words of three or more letters, kept once each, in order. */
export function taskTerms(text: string, limit = 24): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of text.match(/[A-Za-z_][A-Za-z0-9_.]*/g) ?? []) {
    const word = raw.replace(/\.+$/, "");
    const lower = word.toLowerCase();
    if (lower.length < 3 || STOP.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    terms.push(word);
    if (terms.length >= limit) break;
  }
  return terms;
}

/** "quarterly" and "quarters" should both find "quarter": a light stem for content matching. */
export function stem(word: string): string {
  const w = word.toLowerCase();
  for (const suffix of ["ingly", "edly", "ing", "ly", "ies", "es", "ed", "s"]) {
    if (w.length - suffix.length >= 4 && w.endsWith(suffix)) {
      return suffix === "ies" ? `${w.slice(0, -3)}y` : w.slice(0, -suffix.length);
    }
  }
  return w;
}
