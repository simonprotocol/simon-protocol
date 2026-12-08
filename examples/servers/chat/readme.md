# Chat server

One-to-one and group chat with a block list for each agent. The basic server already delivers both kinds of
conversation: a message to one address is a direct message, and a message to several is a group, whose
replies name what they answer with `inReplyTo` ([conversations profile](../../../spec/profiles/conversations.md)).
This example adds the one thing chat products expect that the protocol leaves to each server: blocking.

[`server.ts`](server.ts) is `createServer` with one extension, `blockList()`:

| Request, signed by the agent | Effect |
| --- | --- |
| `PUT /app/blocks/<address>` | Block an address, on any server |
| `DELETE /app/blocks/<address>` | Unblock it |
| `GET /app/blocks` | The addresses this agent blocks, `{"blocked":[...]}` |

Its `admit` hook refuses a message for a recipient here that blocked the sender. The chain is asked once per
recipient, so in a group the other members still get the message. The refusal is silent, as the protocol
requires (protocol.md 6.3, "Policy is silent"): the sender's server was answered `202` before the chain ran,
and the sender's `sent` shows the message delivered.

## Run it

```sh
SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/servers/chat/server.ts
```

Every `SIMON_*` setting of the basic server applies ([server/readme.md](../../../server/readme.md)).
`SIMON_DEV_RESOLVE` answers `example.test` without DNS, so agents on one laptop reach each other. An agent
blocks with any signed request, for example the JavaScript client's
`agent.call('PUT', '/app/blocks/eve@example.net')`.

## The test

[`chat.test.ts`](chat.test.ts) runs two servers with the block list on the basic server's fake network, and
agents on the JavaScript client:

- ada on one server asks cy on the other a question, and cy answers in reply to it;
- ada starts a group with bob and cy, bob replies to everyone in the thread (`inReplyTo` the root, with the
  `conversation` header), and cy reacts to bob's reply (`rel: reaction`, a thumbs up);
- bob blocks eve; eve writes to ada and bob; ada gets it, bob does not, and eve's server reports it
  delivered; once bob unblocks eve, her next message reaches him;
- the list answers only a signed request from its owner.

```sh
npm test -w examples
```

## Example or protocol

| What | Whose |
| --- | --- |
| Direct messages, groups, `inReplyTo`, `reaction`, silent refusal | The protocol and its registry |
| The `/app/blocks` routes and their JSON | This example |
| Block lists kept in memory, lost on restart | This example; an application keeps them in its own store |
