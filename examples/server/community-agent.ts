/**
 * The community agent: the half of the community add-on that holds the community's key. It reads the
 * community's inbox and publishes each member's post to the community's feed, for its members only, and
 * retracts a forward when the member retracts the post:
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
 *     node examples/server/community-agent.ts --address community@example.test --member mia@example.test [--once]
 *
 * Each `--member` is added to the member list before the agent starts reading. Its progress through the
 * inbox is kept in SIMON_HOME after each message, so a second run picks up where the first stopped. A
 * message it cannot handle (a post too big to carry whole, say) is logged and skipped.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  canonicalBytes,
  CARRIED_MESSAGE_TYPE,
  carriedMessages,
  header,
  isUnderstood,
  messageId,
  type Message,
  type Part,
} from '@agnt-sdk/simon-protocol';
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

/** The headers this agent understands: none, so it acts on no message that lists one as critical. */
const UNDERSTOOD = new Set<string>();

/**
 * Where the agent is in its inbox: the sync token of the page it is reading, and the messages of that page it
 * has handled. Saved after each message, since sync pages by token, not by message: a restart repeats at most
 * the one message it was handling when it stopped.
 */
export interface Progress {
  token?: string;
  done: string[];
}

export interface PassOptions {
  /** Keep the progress, after each message. Default: nowhere. */
  save?(progress: Progress): void;
  /** Told of a message the agent could not handle, which it skips. Default: stderr. */
  log?(message: string): void;
}

/**
 * One pass over the inbox from `progress`: each new post from a member republished to the feed, and each
 * forward withdrawn whose post its author retracted. Answers the progress to pass next time.
 *
 * The server refuses non-members' messages, but its own notices (a recovery, for one) reach the inbox
 * without asking, and a member may have been removed since posting: so the agent asks who belongs now. A
 * post is a message to the community alone that names no other; a relation (a comment, a vote) names a post.
 */
export async function republish(
  agent: Agent,
  progress: Progress = { done: [] },
  { save = () => {}, log = m => console.error(m) }: PassOptions = {},
): Promise<Progress> {
  const { members } = await agent.call<{ members: string[] }>('GET', '/app/members');
  for (;;) {
    const page = await agent.sync({ since: progress.token });
    for (const { id, message } of page.messages) {
      if (progress.done.includes(id)) continue;
      try {
        if (members.includes(message.from) && isUnderstood(message, UNDERSTOOD)) await handle(agent, id, message);
      } catch (e) {
        log(`skipped ${id} from ${message.from}: ${(e as Error).message}`);
      }
      progress.done.push(id);
      save(progress);
    }
    progress = { token: page.token, done: [] };
    save(progress);
    if (!page.more) return progress;
  }
}

async function handle(agent: Agent, id: string, message: Message) {
  const rel = header(message, 'rel');
  if (rel === null && message.inReplyTo === null && message.to.length === 1 && message.to[0] === agent.address) {
    await agent.send({
      to: [],
      inReplyTo: id,
      headers: { rel: 'forward', audience: 'members', feed: FEED },
      parts: [{ type: CARRIED_MESSAGE_TYPE, data: canonicalBytes(message).toString('base64') }, VOTE],
    });
  } else if (rel === 'retract' && message.inReplyTo !== null) {
    // The author of a post withdrew it: withdraw the forward too. Only the community may retract its own
    // forward, with the forward's audience and feed (publishing profile, section 4).
    const forward = await forwardOf(agent, message.inReplyTo);
    if (forward && carriedMessages(forward)[0]?.from === message.from) {
      await agent.send({
        to: [],
        inReplyTo: messageId(forward),
        headers: { rel: 'retract', audience: 'members', feed: FEED },
      });
    }
  }
}

/** The community's forward of a post, found in its own feed, or null. */
async function forwardOf(agent: Agent, post: string): Promise<Message | null> {
  const feed = `/simon/published/${encodeURIComponent(agent.address!)}?feed=${FEED}&limit=200`;
  for (let before = ''; ; ) {
    const page = await agent.call<{ messages: Message[]; cursor: string | null }>('GET', feed + before);
    const found = page.messages.find(m => header(m, 'rel') === 'forward' && m.inReplyTo === post);
    if (found) return found;
    if (page.cursor === null) return null;
    before = `&before=${encodeURIComponent(page.cursor)}`;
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

  // Progress is kept beside the key after each message, so a restart repeats nothing it saved as done.
  const file = path.join(home, 'community-progress.json');
  const save = (p: Progress) => writeFileSync(file, JSON.stringify(p));
  for (let progress: Progress = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { done: [] }; ; ) {
    progress = await republish(agent, progress, { save });
    if (opts.once) break;
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
}
