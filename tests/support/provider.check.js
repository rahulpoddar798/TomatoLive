import test from 'node:test';
import assert from 'node:assert/strict';
import { Gemini } from '../../dist/support/gemini.js';

test('Gemini configuration, stateless request, private key and offline mode', async () => {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init });
    return globalThis.Response.json({ steps: [] });
  };
  for (const key of ['', '   '])
    assert.equal(
      await new Gemini(
        { GEMINI_API_KEY: key, OPENAI_API_KEY: 'unrelated' },
        send,
      ).choose('order'),
      null,
    );
  assert.equal(calls.length, 0);
  assert.throws(() => new Gemini({ GEMINI_MODEL: 'untrusted' }));
  for (const value of ['NaN', '10', '16000', '1.5'])
    assert.throws(() => new Gemini({ AI_TIMEOUT_MS: value }));
  const model = new Gemini({ GEMINI_API_KEY: 'fake-test-token' }, send);
  assert.equal(model.timeout, 5000);
  assert.ok(!JSON.stringify(model).includes('fake-test-token'));
  await model.choose('order');
  const [{ url, init }] = calls;
  assert.equal(
    url,
    'https://generativelanguage.googleapis.com/v1beta/interactions',
  );
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers['x-goog-api-key'], 'fake-test-token');
  assert.equal(init.headers.Authorization, undefined);
  assert.equal(JSON.parse(init.body).store, false);
  assert.equal(JSON.parse(init.body).model, 'gemini-3.5-flash-lite');
  assert.ok(!init.body.includes('fake-test-token'));
  const override = new Gemini(
    { GEMINI_API_KEY: 'fake-test-token', GEMINI_MODEL: 'gemini-3.8-flash' },
    send,
  );
  await override.choose('order');
  assert.equal(JSON.parse(calls[1].init.body).model, 'gemini-3.8-flash');
});

export const result = (name) => ({
  steps: [{ type: 'function_call', name, arguments: {} }],
});
test('one sanitized native function selection with no model-supplied identifiers', async () => {
  let count = 0;
  let response;
  const gemini = new Gemini({ GEMINI_API_KEY: 'fake' }, async (_, init) => {
    count++;
    const { tools, input, generation_config } = JSON.parse(init.body);
    assert.deepEqual(
      tools.map((t) => t.name),
      ['get_order_tracking', 'get_delay_analysis'],
    );
    assert.ok(
      tools.every(
        (t) =>
          t.type === 'function' &&
          Object.keys(t.parameters.properties).length === 0,
      ),
    );
    assert.equal(generation_config.tool_choice, 'any');
    assert.doesNotMatch(input, /123|private|example|@/);
    return globalThis.Response.json(response);
  });
  for (const [name, q] of [
    ['get_order_tracking', 'Where is my order?'],
    ['get_delay_analysis', 'Why is it late?'],
  ]) {
    response = result(name);
    assert.equal(await gemini.choose(q + ' 123 private@example.org'), name);
  }
  assert.equal(count, 2);
  const valid = result('get_order_tracking').steps[0];
  for (response of [
    null,
    {},
    result('change_order'),
    { steps: [valid, valid] },
    { steps: [{ ...valid, arguments: { id: '123' } }] },
    { steps: [{ ...valid, arguments: '{}' }] },
    { error: { code: 429 }, steps: [valid] },
  ]) {
    assert.equal(await gemini.choose('why late'), null);
  }
  assert.equal(count, 9);
});
