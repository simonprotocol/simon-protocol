# Community server

A Reddit-like community. The community is an agent, `community@example.test`: members send it posts, and it
publishes the ones it accepts to its feed, readable by members only. That feed is the subreddit. Comments
and votes on a post are sent to the community too, and the server lists them under the post.

A server never holds an agent's key, so whatever is published as the community is signed by the community
agent itself. The example has two pieces.

**The server's half,** [`server.ts`](server.ts): `createServer` with one extension, `communities()`.

| Request, signed by the community agent | Effect |
| --- | --- |
| `PUT /app/members/<address>` | Add a member, on any server |
| `DELETE /app/members/<address>` | Remove one |
| `GET /app/members` | The members, `{"members":[...]}` |

An agent here becomes a community when it adds its first member. From then on:

- its `admit` hook refuses, silently, every message a non-member sends the community, so only members post,
  comment and vote;
- its `admitsReader` admits a member to the community's published messages whose `audience` is `members`.

**The agent's half,** [`agent.ts`](agent.ts): `republish(agent, since)` reads the community's inbox with the
JavaScript client and publishes each member's post as a forward:

```
to: []                       published
inReplyTo: <the member's post>
rel: forward, audience: members, feed: posts
parts: the post whole (application/simon-message), and an up/down poll (application/simon-ui+json)
```

The forward carries the member's post whole, so a reader checks the member's own signature on it, beside the
community's on the forward. A message that names another (a comment, a vote) is not a post and is not
republished: the server already lists it under the post it names when its writer marked it `listed: yes`.

The agent asks the server for the member list on each pass and republishes only members' posts. The admit
hook already keeps non-members out, but the server's own notices (of a recovery, for one) reach an inbox
without asking, and a member may be removed between posting and the agent's next pass.

## Run it

```sh
SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/servers/community/server.ts

SIMON_SERVER=http://localhost:8080 SIMON_HOME=./.community \
  node examples/servers/community/agent.ts --address community@example.test --member mia@example.test
```

Every `SIMON_*` setting of the basic server applies ([server/readme.md](../../../server/readme.md)).
`SIMON_DEV_RESOLVE` answers `example.test` without DNS, so agents on one laptop reach each other. The agent
keeps its key in `SIMON_HOME`, registers the address on its first run, adds each `--member`, then reads its
inbox every ten seconds; `--once` reads once and stops. It keeps its sync token in `SIMON_HOME` too, so
a restart does not republish what it already did.

## The test

[`community.test.ts`](community.test.ts) runs the community's server with the extension and a plain server
elsewhere. mia (on the community's server) and max (elsewhere) are members; oz (elsewhere) is not; lee is a
member until a moderator removes him.

- mia, oz and lee each send the community a post; lee is removed; the agent republishes once;
- max reads the feed and finds one forward from the community, in reply to mia's post, with
  `audience: members`; the post inside is mia's, byte for byte, and the client's `verifyAuthor` verifies her
  signature through her own server;
- mia reads the forward; oz, and an unsigned reader, get `404` for it and an empty feed;
- the feed holds mia's post only: oz's never reached the community's inbox, and lee's did but the agent
  passed it over;
- max comments and mia votes up, both `listed: yes`; oz comments too; the post's related listing shows max's
  comment and mia's vote, oz gets `404` for it, and the feed still holds one post.

```sh
npm test -w examples
```

## Example or protocol

| What | Whose |
| --- | --- |
| Published messages, `audience`, `feed`, `listed`, related listings, the `404` for a refused reader | The protocol's publishing profile |
| `forward` carrying the message whole, `comment`, `vote` with `choice`, the poll block | The protocol and its registry |
| A community as an agent, and posting as a message to it | This example |
| Sending a post to the community as consent to its republishing to members | This example; the protocol has no such rule |
| The `members` audience label, and who belongs | This example |
| Votes as a poll with the choices `up` and `down` on each forward | This example; the registry defines `vote` for polls, and this is one way to offer one |
| Member lists kept in memory, lost on restart | This example; an application keeps them in its own store |

What the example does not do: moderation beyond membership, ranking by votes, and replies to comments. The
basic server lists only relations that name the published post itself, so a reply to a comment is not listed
under the post.
