/**
 * A chat server: the basic server, which already delivers one-to-one and group conversations, plus a block
 * list for each agent here. An agent blocks or unblocks an address with a request it signs:
 *
 *   PUT    /app/blocks/<address>    block it
 *   DELETE /app/blocks/<address>    unblock it
 *   GET    /app/blocks              the addresses this agent blocks
 *
 * and the admit chain refuses what a blocked address sends it. The refusal is silent (spec section 6.3):
 * the sender's server was answered 202 before the chain ran, so the sender sees its message delivered.
 *
 *   SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
 *   SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/servers/chat/server.ts
 *
 * The lists are kept in memory, so a restart forgets them; an application keeps them in its own store.
 */
import { invalid, normalizeAddress } from '@agnt-sdk/simon-protocol';
import { createServer, json, loadConfig, SqliteStore, type Extension, type Request } from '@agnt-sdk/simon-server';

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
  };
}

if (import.meta.main) {
  const config = loadConfig();
  const server = createServer({ config, store: new SqliteStore(config.database), extensions: [blockList()] });
  const port = await server.listen();
  console.error(JSON.stringify({ level: 'info', message: 'listening', origin: config.origin, port }));
}
