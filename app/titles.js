// Calculations that need no page, so they can be tested alone (see the folder "tests").
import { median } from './base.js?v=10';

// Lyrics without times: spreads the lines over the song by their length, through every line with a mark { line: time }.
// Songs usually begin to sing at 8% and stop at 94% of their length.
// Where a verse would be sung slower than usual, it isn't: the rest of the time is a break before the next verse.
export function spreadTimes(lines, marks, length) {
  const given = Object.values(marks);
  const start = Math.min(length * 0.08, ...given.map((t) => t / 2));
  const end = Math.max(length * 0.94, ...given.map((t) => (t + length) / 2));
  const known = Object.entries({ 0: start, [lines.length - 1]: end, ...marks });
  let sung = 0;
  const amount = lines.map(({ text }) => (sung += text.length + 12) - text.length - 12);
  const paceOf = ([line, time], [next, nextTime]) => (nextTime - time) / (amount[next] - amount[line] || 1);
  const marked = Object.entries(marks);
  const usual = median(marked.slice(1).map((mark, k) => paceOf(marked[k], mark))) || Infinity;
  const times = [known[0][1]];
  for (const [k, [next, nextTime]] of known.slice(1).entries()) {
    const [line, time] = known[k];
    const breaks = lines.slice(+line + 1, +next + 1).filter((l) => l.verse).length + !(next in marks);
    const pace = Math.min(paceOf(known[k], [next, nextTime]), breaks ? usual : Infinity);
    const pause = breaks && (nextTime - time - (amount[next] - amount[line]) * pace) / breaks;
    for (let i = +line, paused = 0; i <= next; i++) {
      if (i > line && lines[i].verse) paused += pause;
      times[i] = time + (amount[i] - amount[line]) * pace + paused;
    }
  }
  return times;
}

// Which verses still wait for a tap: those in which no line has a time yet. Gives their first lines, and the number of all verses.
// A text in one piece has no verses. There, a tap on every few lines is enough.
export function tapsNeeded({ lines, marks, found }) {
  const starts = lines.flatMap((l, i) => (l.verse ? [i] : []));
  const marked = Object.keys(marks).map(Number);
  if (starts.length < 2) {
    const close = marked.length > 0 && [...marked, lines.length].every((line, k) => line - (marked[k - 1] ?? -1) <= 8);
    return { verses: 0, waiting: [], done: !!found || close };
  }
  const waiting = found ? [] : starts.filter((from, k) => !marked.some((i) => i >= from && i < (starts[k + 1] ?? lines.length)));
  return { verses: starts.length, waiting, done: !waiting.length };
}
