/**
 * The community agent: the half of the community example that holds the community's key. It reads the
 * community's inbox and publishes each member's post to the community's feed, for its members only:
 *
 *   to: []                                  published
 *   inReplyTo: <the member's post>
 *   headers: rel: forward, audience: members, feed: posts
 *   parts: the member's post whole (application/simon-message), and an up/down poll to vote in
 *
 * The forward carries the post whole, so any reader checks the member's own signature on it, as well as the
 * community's on the forward. Comments and votes are sent to the community, naming the forward; the server
 * lists those marked `listed: yes` under it, so the agent has nothing to do for them.
 *
 *   SIMON_SERVER=http://localhost:8080 SIMON_HOME=./.community \
 *     node examples/servers/community/agent.ts --address community@example.test --member mia@example.test [--once]
 *
 * Each `--member` is added to the member list before the agent starts reading. The sync token is kept in
 * SIMON_HOME, so a second run picks up where the first stopped.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalBytes, CARRIED_MESSAGE_TYPE, header, isUnderstood, type Part } from '@agnt-sdk/simon-protocol';
import type { Agent } from '@agnt-sdk/simon-client';
import { defaultHome, openAgent, saveAddress } from '@agnt-sdk/simon-client/credentials';

/** The community's one feed. A feed name is the author's own choice (publishing profile, section 3). */
export const FEED = 'posts';

/** What every republished post offers to vote in: a poll, so a `vote` relation has choices to name. */
const VOTE: Part = {
  type: 'application/simon-ui+json',
  data: {
    kind: 'poll',
    prompt: 'Vote on this post.',
    choices: [
      { id: 'up', label: 'Up' },
      { id: 'down', label: 'Down' },
    ],
    multiple: false,
  },
  alt: 'Vote up or down.',
};

/** The headers this agent understands: none, so it republishes no message that lists one as critical. */
const UNDERSTOOD = new Set<string>();

/**
 * One pass over the inbox after `since`: each new post from a member republished to the feed. Answers the
 * token to pass next time. The server refuses non-members' messages, but its own notices (a recovery, for
 * one) reach the inbox without asking, and a member may have been removed since posting: so the agent asks
 * who belongs now. A post is a message that names no other; a relation (a comment, a vote) names a post.
 */
export async function republish(agent: Agent, since?: string): Promise<string> {
  const { members } = await agent.call<{ members: string[] }>('GET', '/app/members');
  for (;;) {
    const page = await agent.sync({ since });
    for (const { id, message } of page.messages) {
      if (!members.includes(message.from) || !isUnderstood(message, UNDERSTOOD)) continue;
      if (message.inReplyTo !== null || header(message, 'rel') !== null) continue;
      await agent.send({
        to: [],
        inReplyTo: id,
        headers: { rel: 'forward', audience: 'members', feed: FEED },
        parts: [{ type: CARRIED_MESSAGE_TYPE, data: canonicalBytes(message).toString('base64') }, VOTE],
      });
    }
    since = page.token;
    if (!page.more) return since;
  }
}

if (import.meta.main) {
  const { values: opts } = parseArgs({
    options: {
      address: { type: 'string' },
      member: { type: 'string', multiple: true, default: [] },
      once: { type: 'boolean', default: false },
    },
  });
  const home = defaultHome();
  const agent = openAgent(home, { server: process.env.SIMON_SERVER });
  if (!agent.address) {
    const r = await agent.register({ address: opts.address });
    if (!('keys' in r)) throw new Error(`Registration is ${r.status}: name an address on a domain the server hosts.`);
    saveAddress(home, agent);
  }
  for (const member of opts.member) await agent.call('PUT', `/app/members/${encodeURIComponent(member)}`);
  console.log(`${agent.address} on ${agent.server}`);

  // The sync token is kept beside the key, so a restart does not republish what it already did.
  const tokenFile = path.join(home, 'community-token');
  for (let token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8') : undefined; ; ) {
    token = await republish(agent, token);
    writeFileSync(tokenFile, token);
    if (opts.once) break;
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
}
