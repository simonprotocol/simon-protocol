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
 * Each `--member` is added to the member list before the agent starts reading.
 */
import { parseArgs } from 'node:util';
import { canonicalBytes, CARRIED_MESSAGE_TYPE, header, type Part } from '@agnt-sdk/simon-protocol';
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

/**
 * One pass over the inbox after `since`: each new post from a member republished to the feed. Answers the
 * token to pass next time. The server refused non-members' messages already, so whatever arrives is a
 * member's. A post is a message that names no other; a relation (a comment, a vote) names a post.
 */
export async function republish(agent: Agent, since?: string): Promise<string> {
  for (;;) {
    const page = await agent.sync({ since });
    for (const { id, message } of page.messages) {
      if (message.from === agent.address || message.inReplyTo !== null || header(message, 'rel') !== null) continue;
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

  for (let token: string | undefined; ; ) {
    token = await republish(agent, token);
    if (opts.once) break;
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
}
