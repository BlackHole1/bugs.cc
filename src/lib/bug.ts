/**
 * The site is bugs.cc, so every post gets its own bug: a small pixel insect
 * drawn from the post's slug. The same slug always gives the same bug (both
 * languages of a post share one), and nothing about it is stored; it is
 * computed at build time and rendered as an inline SVG by Bug.astro.
 *
 * The sprite is an 11 x 9 grid, mirrored left to right around the middle
 * column: two rows of antennae, six rows of body (head first) whose width
 * wanders from row to row, two eyes cut out of the head, sometimes a pair
 * of spots, and two to four pairs of legs. The legs exist in two frames
 * (each tip one cell up or one cell down) so the bug can walk in place.
 */

export const BUG_WIDTH = 11;
export const BUG_HEIGHT = 9;

const CENTER = 5;
const BODY_TOP = 2;

export interface BugSprite {
  /** SVG path data of the body and the antennae. */
  body: string;
  /** SVG path data of the legs, first and second frame of the walk. */
  legs: [string, string];
}

type Cell = readonly [x: number, y: number];

/** FNV-1a, 32 bit. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator, plenty for 40 odd decisions. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cells as path data, one rectangle per horizontal run. */
function toPath(cells: Iterable<Cell>): string {
  const rows = new Map<number, number[]>();
  for (const [x, y] of cells) rows.set(y, [...(rows.get(y) ?? []), x]);
  let d = '';
  for (const y of [...rows.keys()].toSorted((a, b) => a - b)) {
    const xs = [...new Set(rows.get(y))].toSorted((a, b) => a - b);
    for (let i = 0; i < xs.length;) {
      const start = xs[i] as number;
      let end = start;
      while (xs[i + 1] === end + 1) end = xs[++i] as number;
      i++;
      d += `M${start} ${y}h${end - start + 1}v1H${start}z`;
    }
  }
  return d;
}

/** Both mirror images of a cell on the right half. */
const mirror = (x: number, y: number): Cell[] => [
  [CENTER + x, y],
  [CENTER - x, y],
];

export function bugSprite(seed: string): BugSprite {
  const next = random(hash(seed));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;

  // Half-width of each body row (cells on each side of the middle column),
  // two rows per segment like an insect: head, thorax, abdomen. One head row
  // is always 5 cells wide, for the eyes; a 0 is a waist one cell wide.
  const half: number[] = [
    ...pick([
      [1, 2],
      [2, 2],
      [2, 1],
    ]),
    ...pick([
      [1, 1],
      [1, 2],
      [2, 2],
      [0, 1],
      [2, 1],
      [0, 2],
    ]),
    ...pick([
      [2, 1],
      [2, 2],
      [3, 2],
      [3, 1],
      [2, 0],
      [1, 1],
      [1, 0],
      [3, 3],
    ]),
  ];

  const body = new Map<string, Cell>();
  const put = (cell: Cell) => body.set(cell.join(), cell);
  const cut = (cell: Cell) => body.delete(cell.join());
  half.forEach((h, row) => {
    for (let x = 0; x <= h; x++) mirror(x, BODY_TOP + row).forEach(put);
  });

  // Eyes: two holes in the wide row of the head.
  mirror(1, BODY_TOP + half.findIndex((h) => h >= 2)).forEach(cut);

  // Sometimes a pair of spots on the abdomen, where there is room for them.
  if (next() < 0.5) {
    const rows = half.flatMap((h, row) => (row >= 4 && h >= 2 ? [row] : []));
    if (rows.length > 0) mirror(1, BODY_TOP + pick(rows)).forEach(cut);
  }

  // Antennae, from the outer cells of the head: bent outward, straight, or short.
  const head = half[0] as number;
  const antennae = pick(['bent', 'bent', 'straight', 'short']);
  mirror(head, BODY_TOP - 1).forEach(put);
  if (antennae !== 'short') {
    mirror(head + (antennae === 'bent' ? 1 : 0), BODY_TOP - 2).forEach(put);
  }

  // Legs: a cell next to the body, then a tip one cell further out, raised
  // in one frame and lowered in the other, neighbours out of step.
  const pairs = pick([2, 3, 3, 3, 4]);
  const legRows = pick(
    pairs === 2
      ? [
          [2, 4],
          [1, 4],
          [2, 5],
        ]
      : pairs === 3
        ? [
            [1, 3, 5],
            [1, 2, 4],
            [2, 3, 5],
            [1, 3, 4],
          ]
        : [
            [1, 2, 3, 5],
            [1, 2, 4, 5],
            [1, 3, 4, 5],
          ],
  );
  const legs: [Cell[], Cell[]] = [[], []];
  legRows.forEach((row, index) => {
    const x = (half[row] as number) + 1;
    const y = BODY_TOP + row;
    const up = index % 2 === 0;
    legs.forEach((frame, n) => {
      frame.push(...mirror(x, y), ...mirror(x + 1, y + (up === (n === 0) ? -1 : 1)));
    });
  });

  return {
    body: toPath(body.values()),
    legs: [toPath(legs[0]), toPath(legs[1])],
  };
}
