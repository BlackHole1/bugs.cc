import { describe, expect, it } from 'vite-plus/test';
import { BUG_HEIGHT, BUG_WIDTH, bugSprite } from '@/lib/bug';

/** Every rectangle of a sprite path as [x, y, width]. */
function runs(d: string): [number, number, number][] {
  return [...d.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
  ]);
}

const seeds = ['404', 'js-string-memory', 'bun-cpu-spin', 'a', '', '中文', 'x'.repeat(200)];
for (let i = 0; i < 300; i++) seeds.push(`post-${i}`);

describe('bugSprite', () => {
  it('draws the same bug for the same seed', () => {
    expect(bugSprite('js-string-memory')).toEqual(bugSprite('js-string-memory'));
  });

  it('draws different bugs for different seeds', () => {
    const distinct = new Set(seeds.map((seed) => bugSprite(seed).body));
    expect(distinct.size).toBeGreaterThan(40);
  });

  it('stays inside the grid and is made of rectangles only', () => {
    for (const seed of seeds) {
      const { body, legs } = bugSprite(seed);
      for (const d of [body, ...legs]) {
        expect(d.replaceAll(/M\d+ \d+h\d+v1H\d+z/g, '')).toBe('');
        for (const [x, y, width] of runs(d)) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x + width).toBeLessThanOrEqual(BUG_WIDTH);
          expect(y).toBeLessThan(BUG_HEIGHT);
        }
      }
    }
  });

  it('is symmetric around the middle column', () => {
    for (const seed of seeds) {
      const { body, legs } = bugSprite(seed);
      for (const d of [body, ...legs]) {
        const cells = new Set(
          runs(d).flatMap(([x, y, width]) =>
            Array.from({ length: width }, (_, i) => `${x + i},${y}`),
          ),
        );
        for (const cell of cells) {
          const [x, y] = cell.split(',').map(Number) as [number, number];
          expect(cells.has(`${BUG_WIDTH - 1 - x},${y}`)).toBe(true);
        }
      }
    }
  });

  it('gives the walk two different leg frames', () => {
    for (const seed of seeds) {
      const { legs } = bugSprite(seed);
      expect(legs[0]).not.toBe(legs[1]);
    }
  });
});
