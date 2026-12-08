/**
 * The community add-on alone, with its agent: one member on the community's server and one on a plain basic
 * server elsewhere, an outsider, and the community agent republishing members' posts.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { carriedMessages, header, messageId, textOf, type Message } from '@agnt-sdk/simon-protocol';
import { verifyAuthor } from '@agnt-sdk/simon-client';
import { texts, World } from './world.ts';
import { FEED, republish } from './community-agent.ts';
import { communities } from './community.ts';

describe('the community add-on', async () => {
  const world = new World();
  after(() => world.close());
  await world.server('alpha', [communities()]);
  await world.server('beta');
  const community = await world.agent('community@alpha.test');
  const mia = await world.agent('mia@alpha.test');
  const max = await world.agent('max@beta.test');
  const oz = await world.agent('oz@beta.test');
  const lee = await world.agent('lee@alpha.test');
  for (const member of ['mia@alpha.test', 'max@beta.test', 'lee@alpha.test']) {
    await community.call('PUT', `/app/members/${member}`);
  }

  const feed = `/simon/published/community@alpha.test?feed=${FEED}`;
  const { id: post } = await mia.send({ to: ['community@alpha.test'], text: 'Show us your desk.' });
  await oz.send({ to: ['community@alpha.test'], text: 'Cheap followers, click here.' });
  await lee.send({ to: ['community@alpha.test'], text: 'Cheap followers, from a member.' });
  await world.work();
  // A moderator removes lee before the agent reads the inbox.
  await community.call('DELETE', '/app/members/lee@alpha.test');
  let token = await republish(community);
  const [forward] = (await world.read('community@alpha.test', feed, max)).json.messages as Message[];

  it("publishes a member's post to the community's feed, carried whole and still the member's", async () => {
    assert.deepEqual(
      [forward.from, forward.inReplyTo, header(forward, 'rel'), header(forward, 'audience')],
      ['community@alpha.test', post, 'forward', 'members'],
    );
    const [original] = carriedMessages(forward) as unknown as Message[];
    assert.deepEqual([messageId(original), original.from, textOf(original)], [post, mia.address, 'Show us your desk.']);
    const checked = await verifyAuthor(original, world.readOptions);
    assert.deepEqual([checked.verified, checked.id], [true, post], "the reader checks mia's own signature");
  });

  it('shows the feed to members and to no one else', async () => {
    const forwardPath = `/simon/messages/${messageId(forward)}`;
    assert.equal((await world.read('community@alpha.test', forwardPath, mia)).status, 200);
    for (const outsider of [oz, null]) {
      assert.equal((await world.read('community@alpha.test', forwardPath, outsider)).status, 404);
    }
    for (const outsider of [oz, null]) {
      assert.deepEqual((await world.read('community@alpha.test', feed, outsider)).json.messages, []);
    }
  });

  it("publishes no outsider's post, nor one from a member removed before the agent read it", async () => {
    const { json } = await world.read('community@alpha.test', feed, mia);
    assert.deepEqual(
      json.messages.map((m: Message) => textOf(carriedMessages(m)[0] as unknown as Message)),
      ['Show us your desk.'],
    );
    const inbox = await texts(community);
    assert.ok(!inbox.includes('Cheap followers, click here.'), "the server refused oz's post");
    assert.ok(inbox.includes('Cheap followers, from a member.'), "lee's arrived, and the agent passed it over");
  });

  it('lists a comment and a vote under the post, and no outsider in either', async () => {
    const on = messageId(forward);
    await max.send({
      to: ['community@alpha.test'],
      inReplyTo: on,
      headers: { rel: 'comment', listed: 'yes' },
      text: 'A door on two trestles.',
    });
    await mia.send({
      to: ['community@alpha.test'],
      inReplyTo: on,
      headers: { rel: 'vote', choice: 'up', listed: 'yes' },
      text: 'up',
    });
    await oz.send({
      to: ['community@alpha.test'],
      inReplyTo: on,
      headers: { rel: 'comment', listed: 'yes' },
      text: 'Click here.',
    });
    await world.work();
    token = await republish(community, token);

    const related = `/simon/messages/${on}/related`;
    const { json } = await world.read('community@alpha.test', related, max);
    // Newest first in the order they reached the community, which a remote writer's may not keep: sorted here.
    assert.deepEqual(json.messages.map((m: Message) => [m.from, header(m, 'rel'), textOf(m)]).sort(), [
      ['max@beta.test', 'comment', 'A door on two trestles.'],
      ['mia@alpha.test', 'vote', 'up'],
    ]);
    assert.equal((await world.read('community@alpha.test', related, oz)).status, 404);
    assert.equal(
      (await world.read('community@alpha.test', feed, max)).json.messages.length,
      1,
      'relations are not posts',
    );
  });
});
