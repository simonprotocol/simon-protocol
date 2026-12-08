/**
 * The three add-ons on one server: one agent chats, publishes for its followers, and belongs to a community,
 * and shares a community post in a chat.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { canonicalBytes, CARRIED_MESSAGE_TYPE, messageId, type Message } from '@agnt-sdk/simon-protocol';
import { republish } from './community-agent.ts';
import { addOns } from './server.ts';
import { texts, World } from './world.ts';

describe('the example server, every add-on at once', async () => {
  const world = new World();
  after(() => world.close());
  await world.server('alpha', addOns());
  const ada = await world.agent('ada@alpha.test');
  const bob = await world.agent('bob@alpha.test');
  const eve = await world.agent('eve@alpha.test');
  const community = await world.agent('community@alpha.test');
  await community.call('PUT', '/app/members/ada@alpha.test');

  it('chats, publishes for followers, and posts to a community, as one agent', async () => {
    await ada.call('PUT', '/app/blocks/eve@alpha.test');
    await ada.send({ to: ['bob@alpha.test'], text: 'Did you see the new post?' });
    // bob follows ada; eve tries to, but ada blocks eve, so her follow never enters the inbox.
    for (const follower of [bob, eve]) {
      await follower.send({ to: ['ada@alpha.test'], headers: { follow: 'blog' }, text: 'Following.' });
    }
    const { id: post } = await ada.send({
      to: [],
      headers: { audience: 'followers', feed: 'blog' },
      text: 'For followers.',
    });
    await ada.send({ to: ['community@alpha.test'], text: 'My desk, for the community.' });
    await world.work();
    await republish(community);

    assert.deepEqual(await texts(bob), ['Did you see the new post?']);
    assert.equal((await world.read('ada@alpha.test', `/simon/messages/${post}`, bob)).status, 200);
    assert.equal((await world.read('ada@alpha.test', `/simon/messages/${post}`, eve)).status, 404);
    const feed = await world.read('community@alpha.test', '/simon/published/community@alpha.test', ada);
    assert.equal(feed.json.messages.length, 1);
  });

  it('stops a follower reading once the author blocks it', async () => {
    const carl = await world.agent('carl@alpha.test');
    await carl.send({ to: ['ada@alpha.test'], headers: { follow: 'blog' }, text: 'Following.' });
    await world.work();
    const { id } = await ada.send({ to: [], headers: { audience: 'followers', feed: 'blog' }, text: 'Later.' });
    const read = async () => (await world.read('ada@alpha.test', `/simon/messages/${id}`, carl)).status;
    assert.equal(await read(), 200);
    await ada.call('PUT', '/app/blocks/carl@alpha.test');
    assert.equal(await read(), 404, 'the block list refuses first, so the follow no longer admits carl');
  });

  it('shares a community post in a chat by reference, since a members-only copy is never forwarded whole', async () => {
    const feed = await world.read('community@alpha.test', '/simon/published/community@alpha.test', ada);
    const [forward] = feed.json.messages as Message[];
    const whole = { type: CARRIED_MESSAGE_TYPE, data: canonicalBytes(forward).toString('base64') };
    const target = `/simon/messages/${messageId(forward)}`;
    const sendWhole = { to: ['bob@alpha.test'], inReplyTo: messageId(forward), headers: { rel: 'forward' } };
    await assert.rejects(ada.send({ ...sendWhole, parts: [whole] }), { code: 'invalid', message: /narrower audience/ });

    const url = `https://simon.alpha.test${target}`;
    await ada.send({
      to: ['bob@alpha.test'],
      text: 'From the community:',
      parts: [{ type: 'application/simon-reference+json', data: { url, name: 'A community post' } }],
    });
    await world.work();
    assert.ok((await texts(bob)).includes('From the community:'));
    // The community's server still decides who reads it: bob once he is a member, not before.
    assert.equal((await world.read('community@alpha.test', target, bob)).status, 404);
    await community.call('PUT', '/app/members/bob@alpha.test');
    assert.equal((await world.read('community@alpha.test', target, bob)).status, 200);
  });
});
