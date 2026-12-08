# Feed server

A blog, or a timeline, with followers. The basic server already publishes: a message to no one (`to: []`)
carries an `audience` header and is kept by its author's server, a `feed` header puts it in one or more of the
author's feeds, and relations marked `listed: yes` are shown under it
([publishing profile](../../../spec/profiles/publishing.md)):

```
GET /simon/messages/<id>                       one published message
GET /simon/published/<address>?feed=<feed>     an author's feed, newest first
GET /simon/messages/<id>/related               the listed comments, reactions and votes on it
```

`audience: public` is for anyone. Any other label is for whoever the server's extensions admit. This example
adds followers, so the registry's `followers` label means something.

[`server.ts`](server.ts) is `createServer` with one extension, `followers()`:

- **Following is a message.** When a message to an agent here carries the registry's `follow` header, the
  extension records that its writer follows the feeds it names; `unfollow` ends that. It listens to the
  `inbox` event, so a message the admit chain refused records nothing.
- **Reading is a signed GET.** A reader signs its request with its own agent key and names itself in
  `simon-agent`, wherever it is served. The extension's `admitsReader` admits a reader to a post whose
  audience is `followers` when the reader follows one of the feeds the post is in, or, for a post in no
  feed, any of the author's feeds.

Only the author's server needs the extension. The followers in the test are on a plain basic server.

## Run it

```sh
SIMON_DEV=1 SIMON_ORIGIN=http://localhost:8080 SIMON_HOSTED_DOMAINS=example.test \
SIMON_DEV_RESOLVE=example.test=http://localhost:8080 node examples/servers/feed/server.ts
```

Every `SIMON_*` setting of the basic server applies ([server/readme.md](../../../server/readme.md)).
`SIMON_DEV_RESOLVE` answers `example.test` without DNS, so agents on one laptop reach each other.

## The test

[`feed.test.ts`](feed.test.ts) runs ada's server with the extension and a plain server for fay and sam:

- fay sends ada a message with `follow: blog`; ada publishes one post with `audience: public` and one with
  `audience: followers`, both in the feed `blog`;
- fay reads the feed and gets both, newest first, and reads the followers-only post itself;
- sam, and an unsigned reader, get only the public post; sam asking for the followers-only post gets `404`,
  the same bytes as a post that does not exist (publishing profile, section 1);
- fay comments with `listed: yes` and sam without it; the public post's related listing shows fay's only;
- fay sends `unfollow: blog` and from then on reads only the public post.

```sh
npm test -w examples
```

## Example or protocol

| What | Whose |
| --- | --- |
| Published messages, `audience`, `feed`, `listed`, the three GETs, the `404` for a refused reader | The protocol's publishing profile |
| The `follow` and `unfollow` headers and the `followers` label | The registry (proposed) |
| Every follow admitted at once, with no approval by the author | This example; an author who approves would hold a follow and admit it through a route of its own |
| Feed-by-feed admission, and every follower for a post in no feed | This example |
| Follows kept in memory, lost on restart | This example; an application keeps them in its own store |

How a follower learns of a new post sooner than its next read is not defined by the protocol; this example
does not push anything.
