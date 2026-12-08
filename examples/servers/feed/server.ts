/**
 * A feed server, for a blog or a timeline: the basic server, which already serves published messages,
 * feeds and the relations listed under them, plus followers.
 *
 * An agent follows feeds by sending their author a message with the `follow` header, naming them, and stops
 * with `unfollow` (registry, headers). This server records both for its own agents, and admits a follower to
 * a post whose `audience` is `followers` (registry, audience labels):
 *
 *   follow: blog                        on fay@elsewhere.test's message to ada@example.test
 *   audience: followers, feed: blog     on ada's post: fay reads it, a stranger gets 404
 *
 * Every follow is admitted at once, as on an open account. An author who approves each follower would hold
 * the follow and admit it later, through a route of its own.
 *
 *   SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
 *   SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/servers/feed/server.ts
 *
 * Follows are kept in memory, so a restart forgets them; an application keeps them in its own store.
 */
import { header, isHeaderName, VERSION, type Message } from '@agnt-sdk/simon-protocol';
import { createServer, loadConfig, SqliteStore, type Extension } from '@agnt-sdk/simon-server';

/** The feed names a header lists, comma separated; names outside the header-name grammar are ignored. */
const feedsIn = (value: string | null) => (value ?? '').split(',').filter(isHeaderName);

export function followers(): Extension {
  /** author -> follower -> the author's feeds it follows */
  const follows = new Map<string, Map<string, Set<string>>>();
  const followed = (author: string, follower: string) => {
    const byFollower = follows.get(author) ?? follows.set(author, new Map()).get(author)!;
    return byFollower.get(follower) ?? byFollower.set(follower, new Set()).get(follower)!;
  };

  return {
    name: 'followers',
    on: {
      // A message entered an agent's inbox here; one the admit chain refused never does. Told at least once,
      // so recording is idempotent. Follows and unfollows count in the order they arrive.
      inbox({ address: author, message: { message } }) {
        if (message.v !== VERSION) return;
        const m = message as Message;
        for (const feed of feedsIn(header(m, 'follow'))) followed(author, m.from).add(feed);
        for (const feed of feedsIn(header(m, 'unfollow'))) followed(author, m.from).delete(feed);
      },
    },
    // Asked only about an audience other than `public`, and never about the author reading its own post.
    admitsReader({ message, audience, reader }) {
      if (audience !== 'followers' || reader === null) return undefined;
      const feeds = follows.get(message.from)?.get(reader);
      if (!feeds?.size) return undefined;
      // A post in feeds is for followers of any of them; a post in no feed is for every follower.
      const postFeeds = feedsIn(header(message as Message, 'feed'));
      return postFeeds.length === 0 || postFeeds.some(f => feeds.has(f)) ? 'admit' : undefined;
    },
  };
}

if (import.meta.main) {
  const config = loadConfig();
  const server = createServer({ config, store: new SqliteStore(config.database), extensions: [followers()] });
  const port = await server.listen();
  console.error(JSON.stringify({ level: 'info', message: 'listening', origin: config.origin, port }));
}
