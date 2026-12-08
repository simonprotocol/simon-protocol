/**
 * The three example servers' tests run whole federations in one process, on the basic server's fake network,
 * DNS and clock (`@agnt-sdk/simon-server/testing`). Agents are the real JavaScript client.
 *
 *   const world = new World();
 *   await world.server('alpha', [blockList()]);       // https://simon.alpha.test, hosting alpha.test
 *   const ada = await world.agent('ada@alpha.test');   // a client Agent, registered
 *   await ada.send({ to: ['bob@beta.test'], text: 'hi' });
 *   await world.work();                                // every server's background work, settled
 */
import type { KeyObject } from 'node:crypto';
import { domainOf, generateKey, signRequest, textOf } from '@agnt-sdk/simon-protocol';
import { Agent, type Delivered, type Fetch, type ReadOptions } from '@agnt-sdk/simon-client';
import { createServer, defineConfig, SqliteStore, type Extension, type SimonServer } from '@agnt-sdk/simon-server';
import { Clock, FakeDns, FakeNet, replyBody, toRequest } from '@agnt-sdk/simon-server/testing';

export class World {
  readonly clock = new Clock();
  readonly dns = new FakeDns();
  readonly net = new FakeNet();
  readonly servers: { server: SimonServer; store: SqliteStore }[] = [];
  /** Each agent's private key, kept so a test can sign a reader's request to another server. */
  readonly #keys = new Map<string, KeyObject>();

  /** fetch, answered by the servers on the fake network. */
  readonly fetch: Fetch = async (url, init = {}) => {
    const u = new URL(url);
    const host = this.net.hosts.get(u.origin);
    if (!host || host === 'down') throw new TypeError(`fetch failed: ${u.host}`);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = init.body == null ? Buffer.alloc(0) : Buffer.from(init.body as string | Uint8Array);
    const reply = await host(toRequest(init.method ?? 'GET', u, headers, body, '192.0.2.50'));
    return new Response(new Uint8Array(replyBody(reply)), { status: reply.status, headers: reply.headers });
  };

  /** How a reader here resolves a domain and fetches documents, for the client's `verifyAuthor`. */
  readonly readOptions: ReadOptions = {
    fetch: this.fetch,
    now: this.clock.now,
    resolver: { txt: name => this.dns.txt(name), get: async () => null },
  };

  /** A basic server at https://simon.<name>.test, hosting <name>.test, with these extensions. */
  async server(name: string, extensions: Extension[] = []): Promise<SimonServer> {
    const origin = `https://simon.${name}.test`;
    const store = new SqliteStore(':memory:');
    const server = createServer({
      config: defineConfig({ origin, hostedDomains: [`${name}.test`], serverKey: generateKey().privateKey }),
      store,
      extensions,
      dns: this.dns,
      http: this.net,
      now: this.clock.now,
      log: () => {},
      worker: false,
    });
    this.net.hosts.set(origin, req => server.handle(req));
    this.dns.point(`${name}.test`, origin);
    this.servers.push({ server, store });
    return server;
  }

  /** A solo agent registered at `address`, on the server its domain names. */
  async agent(address: string): Promise<Agent> {
    const key = generateKey().privateKey;
    const agent = new Agent({ server: this.origin(address), key, fetch: this.fetch, now: this.clock.now });
    await agent.register({ address });
    this.#keys.set(address, key);
    return agent;
  }

  /** The origin of the server an address's domain names here. */
  origin(address: string): string {
    return `https://simon.${domainOf(address)}`;
  }

  /**
   * A GET of a published message, feed or listing at `author`'s server, as `reader` would ask it: signed with
   * its own key and naming itself in `simon-agent` (publishing profile, section 1), or unsigned for nobody.
   */
  async read(author: string, path: string, reader: Agent | null) {
    const url = `${this.origin(author)}${path}`;
    const signed = reader
      ? signRequest(this.#keys.get(reader.address!)!, {
          method: 'GET',
          url,
          now: this.clock.t,
          agent: reader.address!,
        })
      : {};
    const res = await this.fetch(url, { headers: signed });
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, bytes, json: JSON.parse(new TextDecoder().decode(bytes)) };
  }

  /** Every server's background work, until nothing is left. */
  async work() {
    for (let round = 0; round < 3; round++) for (const s of this.servers) await s.server.work();
  }

  async close() {
    for (const s of this.servers) {
      await s.server.close();
      await s.store.close();
    }
  }
}

/** The messages an agent received, oldest first: its inbox, without what it sent. */
export async function inbox(agent: Agent): Promise<Delivered[]> {
  const received: Delivered[] = [];
  for (let since: string | undefined; ; ) {
    const page = await agent.sync({ since, limit: 200 });
    received.push(...page.messages.filter(m => m.message.from !== agent.address));
    if (!page.more) return received;
    since = page.token;
  }
}

/** The text of each message an agent received, oldest first. */
export const texts = async (agent: Agent) => (await inbox(agent)).map(d => textOf(d.message));
