/**
 * The block list add-on alone, on two servers: a one-to-one exchange, a group of three with a reply in its
 * thread and a reaction, and a blocked sender whose message never reaches the agent that blocked it.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { header, textOf } from '@agnt-sdk/simon-protocol';
import { inbox, texts, World } from './world.ts';
import { blockList } from './blocks.ts';

describe('the block list add-on', async () => {
  const world = new World();
  after(() => world.close());
  await world.server('alpha', [blockList()]);
  await world.server('beta', [blockList()]);
  const ada = await world.agent('ada@alpha.test');
  const bob = await world.agent('bob@alpha.test');
  const cy = await world.agent('cy@beta.test');
  const eve = await world.agent('eve@beta.test');

  it('carries a one-to-one exchange between servers', async () => {
    const { id } = await ada.send({ to: ['cy@beta.test'], text: 'Lunch on Friday?' });
    await world.work();
    const [question] = await inbox(cy);
    assert.equal(question.id, id);
    await cy.send({ to: ['ada@alpha.test'], inReplyTo: id, text: 'Yes, at noon.' });
    await world.work();
    const [answer] = await inbox(ada);
    assert.deepEqual([textOf(answer.message), answer.message.inReplyTo], ['Yes, at noon.', id]);
  });

  it('carries a group of three: a root to two, a reply to everyone in its thread, and a reaction', async () => {
    const group = ['ada@alpha.test', 'bob@alpha.test', 'cy@beta.test'];
    const others = (me: string) => group.filter(a => a !== me);
    const { id: root } = await ada.send({ to: others(ada.address!), text: 'Who is bringing the slides?' });
    await world.work();
    const { id: reply } = await bob.send({
      to: others(bob.address!),
      inReplyTo: root,
      headers: { conversation: root },
      text: 'I am.',
    });
    await cy.send({ to: others(cy.address!), inReplyTo: reply, headers: { rel: 'reaction' }, text: '👍' });
    await world.work();

    const thread = (await inbox(ada)).filter(d => d.id === reply || d.message.inReplyTo === reply);
    assert.deepEqual(
      thread.map(d => [d.message.from, textOf(d.message), header(d.message, 'rel')]),
      [
        ['bob@alpha.test', 'I am.', null],
        ['cy@beta.test', '👍', 'reaction'],
      ],
    );
    assert.ok((await texts(cy)).includes('I am.'), 'the reply reached the member on the other server');
  });

  it('keeps a blocked sender from the agent that blocked it, silently, and only from that agent', async () => {
    assert.deepEqual(await bob.call('PUT', '/app/blocks/eve@beta.test'), { blocked: ['eve@beta.test'] });
    const { id } = await eve.send({ to: ['ada@alpha.test', 'bob@alpha.test'], text: 'Buy my course.' });
    await world.work();
    assert.ok(!(await texts(bob)).includes('Buy my course.'), 'bob blocked eve');
    assert.ok((await texts(ada)).includes('Buy my course.'), 'ada did not');
    // Policy is silent: eve's server was answered 202 for both, so eve sees the message delivered.
    assert.deepEqual(
      (await eve.sent(id)).servers.map(s => s.status),
      ['delivered'],
    );

    assert.deepEqual(await bob.call('DELETE', '/app/blocks/eve@beta.test'), { blocked: [] });
    await eve.send({ to: ['bob@alpha.test'], text: 'Sorry about that.' });
    await world.work();
    assert.ok((await texts(bob)).includes('Sorry about that.'), 'unblocked, eve reaches bob again');
  });

  it('answers the block list only to the agent that signs for it', async () => {
    await bob.call('PUT', '/app/blocks/eve@beta.test');
    assert.deepEqual(await bob.call('GET', '/app/blocks'), { blocked: ['eve@beta.test'] });
    assert.deepEqual(await ada.call('GET', '/app/blocks'), { blocked: [] }, "ada's list, not bob's");
    const res = await world.fetch('https://simon.alpha.test/app/blocks');
    assert.equal(res.status, 401);
  });
});
