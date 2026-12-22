/**
 * Comments of bugs.cc at https://comments.bugs.cc: chimein
 * (https://github.com/BlackHole1/chimein) with this site's options. chimein's
 * Worker is not on npm, so wrangler.jsonc clones the pinned tag into
 * `.chimein/` (git-ignored) before it bundles this file.
 */
import { createApp } from './.chimein/packages/worker/src/app.ts';

const app = createApp({
  fields: { name: 'optional', email: 'hidden' },
  // Comments are public as soon as they are posted.
  premoderation: false,
  privateComments: false,
  likes: true,
  selfDelete: true,
  rateLimit: true,
  // The site, and `vpr dev` / `vpr preview`.
  allowedOrigins: ['https://bugs.cc', 'http://localhost:4321'],
});

/** The most comments one IP can post within WINDOW milliseconds. */
const POSTS = 2;
const WINDOW = 60_000;

/**
 * Counts posts in D1. Cloudflare's rate limit binding counts per location and
 * lags behind, so in practice it let five posts in a row through. One INSERT
 * that checks the count itself is exact, also for posts sent at the same time.
 * Rows hold chimein's hashed IP and are removed by the first post after WINDOW.
 */
async function limitPosts(db, key) {
  const now = Date.now();
  const results = await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS recent_posts (key TEXT NOT NULL, at INTEGER NOT NULL)'),
    db.prepare('DELETE FROM recent_posts WHERE at <= ?').bind(now - WINDOW),
    db
      .prepare(
        'INSERT INTO recent_posts (key, at) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM recent_posts WHERE key = ?1) < ?3',
      )
      .bind(key, now, POSTS),
  ]);
  return { success: results[2].meta.changes === 1 };
}

export default {
  /**
   * chimein asks one limiter about everything, with `post:`, `like:` or
   * `delete:` in front of the visitor's hashed IP. Only posts need the exact
   * count; the binding is good enough for likes and deletions.
   */
  fetch(request, env, ctx) {
    const RATE_LIMITER = {
      limit: (options) =>
        options.key.startsWith('post:')
          ? limitPosts(env.DB, options.key)
          : env.RATE_LIMITER.limit(options),
    };
    return app.fetch(request, { ...env, RATE_LIMITER }, ctx);
  },
};
