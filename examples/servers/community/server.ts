/**
 * A community server, Reddit-like: a community is an agent here, `community@example.test`, whose published
 * feed is the community. This extension is the server's half: who belongs.
 *
 * The community agent keeps its member list with requests it signs:
 *
 *   PUT    /app/members/<address>    add a member, on any server
 *   DELETE /app/members/<address>    remove one
 *   GET    /app/members              the members
 *
 * An agent here is a community once it has added a member. Then the admit chain refuses, silently, anything
 * a non-member sends it, so only members post, comment and vote; and a published message of the community
 * whose `audience` is `members` admits its members as readers.
 *
 * The other half is the community agent itself (agent.ts), which holds the community's key: the server never
 * does, so only the agent can publish as the community.
 *
 *   SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
 *   SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/servers/community/server.ts
 *
 * Member lists are kept in memory, so a restart forgets them; an application keeps them in its own store.
 */
import { invalid, normalizeAddress } from '@agnt-sdk/simon-protocol';
import { createServer, json, loadConfig, SqliteStore, type Extension, type Request } from '@agnt-sdk/simon-server';

export function communities(): Extension {
  /** Members, by the community agent here they belong to. */
  const members = new Map<string, Set<string>>();
  /** A community's member list, made on first use: the agent is a community from then on. */
  const membersOf = (community: string) => members.get(community) ?? members.set(community, new Set()).get(community)!;
  const named = (req: Request) => {
    const address = normalizeAddress(req.params.address);
    if (!address) throw invalid('The path names a member, name@domain.', { field: 'address' });
    return address;
  };

  return {
    name: 'communities',
    routes: [
      {
        method: 'PUT',
        path: '/app/members/:address',
        async handle(req, api) {
          const { address } = await api.authenticate(req);
          membersOf(address).add(named(req));
          return json({ members: [...membersOf(address)] });
        },
      },
      {
        method: 'DELETE',
        path: '/app/members/:address',
        async handle(req, api) {
          const { address } = await api.authenticate(req);
          members.get(address)?.delete(named(req));
          return json({ members: [...(members.get(address) ?? [])] });
        },
      },
      {
        method: 'GET',
        path: '/app/members',
        async handle(req, api) {
          const { address } = await api.authenticate(req);
          return json({ members: [...(members.get(address) ?? [])] });
        },
      },
    ],
    admit: ({ message, recipient }) => {
      const belong = members.get(recipient);
      return belong && !belong.has(message.from) ? 'refuse' : undefined;
    },
    // Asked only about an audience other than `public`, and never about the community reading its own post.
    admitsReader: ({ message, audience, reader }) =>
      audience === 'members' && reader !== null && members.get(message.from)?.has(reader) ? 'admit' : undefined,
  };
}

if (import.meta.main) {
  const config = loadConfig();
  const server = createServer({ config, store: new SqliteStore(config.database), extensions: [communities()] });
  const port = await server.listen();
  console.error(JSON.stringify({ level: 'info', message: 'listening', origin: config.origin, port }));
}
