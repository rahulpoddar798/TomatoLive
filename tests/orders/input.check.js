import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ValidationPipe, BadRequestException } from '@nestjs/common';
import { CreateOrder, normalize } from '../../dist/orders/create-order.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  forbidUnknownValues: true,
});
const line = { name: ' Rice ', quantity: 2, unit_price: 250 };
const input = {
  restaurant_id: 'AAAAAAAA-AAAA-4AAA-AAAA-AAAAAAAAAAAA',
  items: [line],
  delivery: { lat: -90, lng: 180 },
};
async function parse(body, key) {
  return normalize(
    await pipe.transform(body, { type: 'body', metatype: CreateOrder }),
    key,
  );
}
test('normalize request order, names and UUID case, preserve item order and exact totals', async () => {
  const order = await parse(input, 'a');
  assert.equal(order.total, 500);
  assert.equal(order.body.items[0].name, 'Rice');
  assert.deepEqual(
    order,
    await parse(
      {
        delivery: { lng: 180, lat: -90 },
        items: [{ quantity: 2, unit_price: 250, name: 'Rice' }],
        restaurant_id: input.restaurant_id.toLowerCase(),
      },
      'a',
    ),
  );
  const max = 2147483647;
  const items = [
    { ...line, quantity: 1, unit_price: max },
    { ...line, unit_price: 0 },
  ];
  assert.equal((await parse({ ...input, items }, 'a'.repeat(255))).total, max);
});
test('invalid keys, coordinates, unknown fields, empty, invalid and overflowing items', async () => {
  for (const key of [undefined, '', ' ', 'a,b', 'a'.repeat(256), ['a']])
    await assert.rejects(parse(input, key), BadRequestException);
  for (const change of [
    { restaurant_id: 'bad' },
    { total: 1 },
    { delivery: null },
    { delivery: { lat: 91, lng: 0 } },
    { delivery: { lat: 0, lng: -181 } },
    { delivery: { lat: 0, lng: 0, extra: 1 } },
    { items: [] },
    { items: Array(101).fill(line) },
    { items: [[]] },
    { items: [null] },
    { items: [{ ...line, quantity: 1, unit_price: 2147483647 }, line] },
  ])
    await assert.rejects(
      parse({ ...input, ...change }, 'a'),
      BadRequestException,
    );
  for (const change of [
    { name: ' ' },
    { name: 'bad\0' },
    { name: '\ud800' },
    { quantity: 0 },
    { quantity: 1.5 },
    { quantity: '1' },
    { unit_price: -1 },
    { unit_price: 0 },
    { unit_price: 0.5 },
    { unit_price: 2147483647 },
    { price: 1 },
  ])
    await assert.rejects(
      parse({ ...input, items: [{ ...line, ...change }] }, 'a'),
      BadRequestException,
    );
});
