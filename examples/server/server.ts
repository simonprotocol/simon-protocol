/**
 * One server for chat, feeds and communities: the basic server plus three add-ons. Each add-on is one file
 * that can be copied alone; an application is the basic server plus the add-ons it needs.
 *
 *   SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
 *   SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/server/server.ts
 *
 * How they share the hooks. Every hook is a chain, run in the order of this list (server/readme.md,
 * Extensions):
 *
 *   admit         blocks and community each answer `refuse` or nothing, never `accept`. The first decision
 *                 ends the chain, so a refusal from either stands whatever the order. An add-on that
 *                 answered `accept` would end the chain for those after it, so it would go last.
 *   admitsReader  blocks refuses a reader its author blocked, for any label; followers then answers for
 *                 `followers`, community for `members`, and each says nothing about any other label. Here
 *                 order matters: the first decision ends the chain, so blocks must come before the add-ons
 *                 that admit, or a follower blocked after following would still read.
 *   on.inbox      followers records a follow only from a message that entered the inbox, so a follow from
 *                 a blocked sender, or from a non-member to a community, records nothing.
 *
 * Blocks come first: what a person refused is settled before any application rule is asked.
 *
 * Only the `202` is silent. A blocked agent can still infer a block: a follow that never admits it, a comment
 * that is never listed.
 */
import { createServer, loadConfig, SqliteStore, type Extension } from '@agnt-sdk/simon-server';
import { blockList } from './blocks.ts';
import { communities } from './community.ts';
import { followers } from './followers.ts';

/** The add-ons, each with its own state, so every server made with them gets its own. */
export const addOns = (): Extension[] => [blockList(), communities(), followers()];

if (import.meta.main) {
  const config = loadConfig();
  const server = createServer({ config, store: new SqliteStore(config.database), extensions: addOns() });
  const port = await server.listen();
  console.error(JSON.stringify({ level: 'info', message: 'listening', origin: config.origin, port }));
}
