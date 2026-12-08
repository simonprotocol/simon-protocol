/**
 * The followers add-on alone: a blog with followers. Its author's server runs the add-on; its readers are on
 * a plain basic server, which needs nothing more: following is a message, and reading is a signed GET.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { textOf, type Message } from '@agnt-sdk/simon-protocol';
import { World } from './world.ts';
import { followers } from './followers.ts';

describe('the followers add-on', async () => {
  const world = new World();
  after(() => world.close());
  await world.server('alpha', [followers()]);
  await world.server('beta');
  const ada = await world.agent('ada@alpha.test');
  const fay = await world.agent('fay@beta.test');
  const sam = await world.agent('sam@beta.test');

  const blog = '/simon/published/ada@alpha.test?feed=blog';
  const textsOf = (listing: { messages: Message[] }) => listing.messages.map(m => textOf(m));

  await fay.send({ to: ['ada@alpha.test'], headers: { follow: 'blog' }, text: 'Following your blog.' });
  await world.work();
  const { id: open } = await ada.send({ to: [], headers: { audience: 'public', feed: 'blog' }, text: 'For anyone.' });
  const { id: closed } = await ada.send({
    to: [],
    headers: { audience: 'followers', feed: 'blog' },
    text: 'For followers.',
  });

  it('shows a follower both posts, newest first', async () => {
    const { json } = await world.read('ada@alpha.test', blog, fay);
    assert.deepEqual(textsOf(json), ['For followers.', 'For anyone.']);
    assert.equal((await world.read('ada@alpha.test', `/simon/messages/${closed}`, fay)).status, 200);
  });

  it('shows anyone else only the public post, and answers the other as a post that does not exist', async () => {
    for (const reader of [sam, null]) {
      assert.deepEqual(textsOf((await world.read('ada@alpha.test', blog, reader)).json), ['For anyone.']);
    }
    const refused = await world.read('ada@alpha.test', `/simon/messages/${closed}`, sam);
    const missing = await world.read('ada@alpha.test', `/simon/messages/${'0'.repeat(64)}`, null);
    assert.equal(refused.status, 404);
    assert.deepEqual(refused.bytes, missing.bytes, 'the same bytes: the refusal tells nothing about the post');
  });

  it('lists a comment its writer marked listed under the post, and not one left unmarked', async () => {
    await fay.send({
      to: ['ada@alpha.test'],
      inReplyTo: open,
      headers: { rel: 'comment', listed: 'yes' },
      text: 'Well put.',
    });
    await sam.send({ to: ['ada@alpha.test'], inReplyTo: open, headers: { rel: 'comment' }, text: 'Just for ada.' });
    await world.work();
    const { json } = await world.read('ada@alpha.test', `/simon/messages/${open}/related`, null);
    assert.deepEqual(textsOf(json), ['Well put.']);
  });

  it('admits a follower feed by feed, and to a post in no feed for following any', async () => {
    const { id: news } = await ada.send({
      to: [],
      headers: { audience: 'followers', feed: 'news' },
      text: 'For followers of news.',
    });
    const { id: loose } = await ada.send({ to: [], headers: { audience: 'followers' }, text: 'In no feed.' });
    const status = async (id: string) => (await world.read('ada@alpha.test', `/simon/messages/${id}`, fay)).status;
    assert.equal(await status(news), 404, 'fay follows blog, not news');
    assert.equal(await status(loose), 200, 'a post in no feed is for every follower');
    assert.equal((await world.read('ada@alpha.test', `/simon/messages/${loose}`, sam)).status, 404);
  });

  it('stops admitting a follower once it unfollows', async () => {
    await fay.send({ to: ['ada@alpha.test'], headers: { unfollow: 'blog' }, text: 'Unfollowing.' });
    await world.work();
    assert.deepEqual(textsOf((await world.read('ada@alpha.test', blog, fay)).json), ['For anyone.']);
  });
});
