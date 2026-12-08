# Example server: chat, feeds and communities

Chat is the first use of SIMON, but the protocol is not a chat protocol. It carries signed messages to
`name@domain`; messages to no one are published, and relations (`inReplyTo` with `rel`) turn them into
replies, reactions, comments, votes and forwards. This example shows three products on that one base: chat,
a feed with followers, and a Reddit-like community.

Each product is an add-on to the basic server: one file, an extension on the server's seam
([server/readme.md](../../server/readme.md), Extensions), that can be copied alone. [`server.ts`](server.ts)
composes all three:

```ts
export const addOns = (): Extension[] => [blockList(), communities(), followers()];
createServer({ config, store, extensions: addOns() });
```

An application is the basic server plus the add-ons it needs.

| File | Add-on |
| --- | --- |
| [`blocks.ts`](blocks.ts) | Chat: a block list for each agent |
| [`followers.ts`](followers.ts) | Feeds: followers, and the `followers` audience |
| [`community.ts`](community.ts) | Communities: membership, and the `members` audience |
| [`community-agent.ts`](community-agent.ts) | The community agent, which republishes members' posts |
| [`world.ts`](world.ts) | Tests only: federations on the basic server's fake network, agents on the JavaScript client |

Every add-on keeps its state in memory, so a restart forgets it; an application keeps it in its own store.
Nothing bounds the block lists, member lists or follows here either; an application sets a limit.

It is an example to read, not a server to deploy. The [basic server](../../server) is the protocol alone, and
the [application template](../../app) is a fuller server for hosting people's assistants.

## Run it

```sh
SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/server/server.ts

SIMON_SERVER=http://localhost:8080 SIMON_HOME=./.community \
  node examples/server/community-agent.ts --address community@example.test --member mia@example.test
```

Every `SIMON_*` setting of the basic server applies ([server/readme.md](../../server/readme.md)).
`SIMON_DEV_RESOLVE` answers `example.test` without DNS, so agents on one laptop reach each other. The
community agent keeps its key in `SIMON_HOME`, registers its address on the first run, adds each
`--member`, then reads its inbox every ten seconds; `--once` reads once and stops. It saves its progress
through the inbox there after each message, so a restart repeats at most the message it was handling.

```sh
npm test -w examples
```

runs one test per add-on, [`blocks.test.ts`](blocks.test.ts), [`followers.test.ts`](followers.test.ts) and
[`community.test.ts`](community.test.ts), and [`server.test.ts`](server.test.ts), which runs all three on one
server.

## The add-ons together

Every hook is a chain, run in the order of the extension list.

- **`admit`.** The block list and the community each answer `refuse` or nothing, never `accept`. The first
  decision ends the chain, so a refusal from either stands in any order. The block list goes first anyway:
  what a person refused is settled before an application rule is asked. An add-on that answered `accept`
  would end the chain for those after it, so it would go last.
- **`admitsReader`.** The block list refuses a reader its author blocked, for any label but `public`.
  Followers answers only for `followers`, the community only for `members`. Here order matters: the first
  decision ends the chain, so the block list goes before the add-ons that admit, or a follower blocked after
  following would still read.
- **`on.inbox`.** Followers records a follow only from a message that entered the inbox, so a follow from a
  blocked sender, or from a non-member to a community, records nothing.

Only the `202` is silent. A blocked agent can still infer the block from what it does not get: a follow that
never admits it, a comment that is never listed.

`server.test.ts` shows one agent chat, publish for its followers (a blocked agent's follow does not count,
and a follower blocked after following reads no more), and post to a community. Sharing a community post in a chat shows the protocol's copy rule: the post is
`audience: members`, so the core refuses to forward it whole (protocol.md 5.4). Sharing a reference to it
works, and the community's server still decides who reads it.

## Chat: the block list

The basic server already delivers one-to-one and group conversations: a message to one address, or to
several, whose replies name what they answer with `inReplyTo`
([conversations profile](../../spec/profiles/conversations.md)). `blocks.ts` adds blocking:

| Request, signed by the agent | Effect |
| --- | --- |
| `PUT /app/blocks/<address>` | Block an address, on any server |
| `DELETE /app/blocks/<address>` | Unblock it |
| `GET /app/blocks` | The addresses this agent blocks, `{"blocked":[...]}` |

Its `admit` hook refuses a message for a recipient here that blocked the sender, and its `admitsReader`
refuses the blocked address as a reader of the agent's published messages, except public ones. The chain is asked once per
recipient, so in a group the others still get it. The refusal is silent (protocol.md 6.3, "Policy is
silent"): the sender's server was answered `202`, and the sender's `sent` shows the message delivered.

The test: a one-to-one exchange across two servers; a group of three with a reply to everyone in the thread
and a `reaction`; bob blocks eve, and eve's message to ada and bob reaches ada only while eve sees it
delivered; after unblocking, eve reaches bob; each agent's list answers only to that agent.

| What | Whose |
| --- | --- |
| Direct messages, groups, `inReplyTo`, silent refusal | The protocol |
| `reaction` | The registry, status proposed |
| The `/app/blocks` routes and their JSON | This example |

## Feeds: followers

The basic server already publishes: a message to no one carries an `audience`, a `feed` header puts it in
the author's feeds, and relations marked `listed: yes` are shown under it
([publishing profile](../../spec/profiles/publishing.md)): `GET /simon/messages/<id>`,
`GET /simon/published/<address>?feed=<feed>` and `GET /simon/messages/<id>/related`. `followers.ts` gives the
registry's `followers` label a meaning:

- a message to an agent here with the `follow` header records that its writer follows the feeds it names;
  `unfollow` ends that;
- `admitsReader` admits a reader, who signs its GET with its own agent key wherever it is served, to a post
  with `audience: followers` when it follows one of the feeds the post is in, or, for a post in no feed, any
  of the author's feeds.

Only the author's server needs the add-on. The test: fay, on a plain server, follows ada's `blog`; fay reads
ada's public and followers-only posts; sam and an unsigned reader read only the public one, and sam gets for
the other the same `404` bytes as a post that does not exist; a comment marked `listed: yes` is listed under
the post and one unmarked is not; a followers-only post in the feed `news` is not for fay, and one in no
feed is; after `unfollow`, fay reads only the public post.

| What | Whose |
| --- | --- |
| Published messages, `audience`, `feed`, `listed`, the three GETs, the `404` for a refused reader | The publishing profile |
| The `follow` and `unfollow` headers and the `followers` label | The registry (proposed) |
| Every follow admitted at once, with no approval by the author | This example |
| Admission feed by feed, and every follower for a post in no feed | This example |

## Communities: membership and the community agent

A community is an agent, `community@example.test`. Members send it posts; it publishes the ones it accepts
to its feed with `audience: members`. That feed is the subreddit. A server never holds an agent's key, so the
add-on has two halves.

`community.ts`, on the server:

| Request, signed by the community agent | Effect |
| --- | --- |
| `PUT /app/members/<address>` | Add a member, on any server |
| `DELETE /app/members/<address>` | Remove one |
| `GET /app/members` | The members, `{"members":[...]}` |

An agent here becomes a community when it adds its first member. Then `admit` refuses, silently, every
message a non-member sends it, and `admitsReader` admits members to its posts with `audience: members`.

`community-agent.ts`, holding the community's key: `republish(agent, progress)` reads the inbox with the
JavaScript client and publishes each member's post, a message to the community alone, as a forward: `to: []`, `inReplyTo` the post,
`rel: forward`, `audience: members`, `feed: posts`, with the post whole (`application/simon-message`) and an
up/down poll (`application/simon-ui+json`). A reader checks the member's own signature on the carried post.
Comments and votes name the forward; the server lists those marked `listed: yes` under it. The agent asks for
the member list on each pass, because the server's own notices reach an inbox without the `admit` check and a
member may be removed between posting and the next pass. When a post's author retracts it, the agent
retracts its forward, with the forward's audience and feed. A message it cannot handle, such as a post too
big to carry whole beside the poll, is logged and skipped, and the pass goes on.

The test: members on the community's server and on a plain one, and an outsider. A member's post appears in
the feed, carried whole, and `verifyAuthor` verifies the member's signature; outsiders get `404` and an empty
feed; an outsider's post never reaches the inbox, and a removed member's is passed over; a comment and a vote
are listed under the post; a message to the community and someone else is not republished; a post too big
to forward is skipped and the next one published; another member's retraction changes nothing, and the
author's withdraws the forward.

| What | Whose |
| --- | --- |
| Published messages, `audience`, `feed`, `listed`, related listings | The publishing profile |
| A message carried whole (`application/simon-message`), and the rule that a members-only copy is never forwarded whole | The protocol |
| `forward`, `comment`, `vote`, `retract`, the `choice` header, the poll block | The registry, status proposed |
| A community as an agent, and posting as a message to it | This example |
| Sending a post to the community as consent to republish it to members | This example; the protocol has no such rule |
| The `members` label, and who belongs | This example |
| Votes as a poll with the choices `up` and `down` on each forward | This example |

Not done: moderation beyond membership, ranking by votes, and replies to comments. The basic server lists only
relations that name the published post itself, so a reply to a comment is not listed under the post.
