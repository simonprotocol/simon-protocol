/**
 * The block list add-on, for chat. The basic server already delivers one-to-one and group conversations;
 * this adds a block list for each agent here. An agent blocks or unblocks an address with a request it signs:
 *
 *   PUT    /app/blocks/<address>    block it
 *   DELETE /app/blocks/<address>    unblock it
 *   GET    /app/blocks              the addresses this agent blocks
 *
 * and the admit chain refuses what a blocked address sends it. The refusal is silent (spec section 6.3):
 * the sender's server was answered 202 before the chain ran, so the sender sees its message delivered.
 * A blocked address also reads none of the agent's published messages but its public ones, whatever another
 * add-on would admit it to: put this add-on first, so its refusal ends the reader chain.
 *
 * The lists are kept in memory, so a restart forgets them, and nothing bounds their size; an application
 * keeps them in its own store, with a limit.
 */
import { invalid, normalizeAddress } from '@agnt-sdk/simon-protocol';
import { json, type Extension, type Request } from '@agnt-sdk/simon-server';

export function blockList(): Extension {
  /** Blocked addresses, by the agent here that blocked them. */
  const blocks = new Map<string, Set<string>>();
  const listOf = (agent: string) => blocks.get(agent) ?? blocks.set(agent, new Set()).get(agent)!;
  const named = (req: Request) => {
    const address = normalizeAddress(req.params.address);
    if (!address) throw invalid('The path names an address to block, name@domain.', { field: 'address' });
    return address;
  };

  return {
    name: 'block-list',
    routes: [
      {
        method: 'PUT',
        path: '/app/blocks/:address',
        async handle(req, api) {
          const { address } = await api.authenticate(req);
          listOf(address).add(named(req));
          return json({ blocked: [...listOf(address)] });
        },
      },
      {
        method: 'DELETE',
        path: '/app/blocks/:address',
        async handle(req, api) {
          const { address } = await api.authenticate(req);
          listOf(address).delete(named(req));
          return json({ blocked: [...listOf(address)] });
        },
      },
      {
        method: 'GET',
        path: '/app/blocks',
        async handle(req, api) {
          const { address } = await api.authenticate(req);
          return json({ blocked: [...listOf(address)] });
        },
      },
    ],
    // Asked once for each recipient here. Refusing for one leaves the message to the others in a group.
    admit: ({ message, recipient }) => (blocks.get(recipient)?.has(message.from) ? 'refuse' : undefined),
    // Asked only about an audience other than `public`: a follower blocked after following reads no more.
    admitsReader: ({ message, reader }) =>
      reader !== null && blocks.get(message.from)?.has(reader) ? 'refuse' : undefined,
  };
}
