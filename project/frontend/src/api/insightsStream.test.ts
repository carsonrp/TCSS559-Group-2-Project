import { createSseParser } from './insightsStream';

test('parses events split across chunks and skips heartbeat comments', () => {
  const events: { event: string; data: string }[] = [];
  const retries: number[] = [];
  const parse = createSseParser((e) => events.push(e), (ms) => retries.push(ms));

  parse('retry: 5000\n\nevent: summ');
  parse('ary\ndata: {"data":{"a":1}}\n');
  parse('\n: ping\n\n');
  parse('data: line one\r\ndata: line two\r\n\r\n');

  expect(retries).toEqual([5000]);
  expect(events).toEqual([
    { event: 'summary', data: '{"data":{"a":1}}' },
    { event: 'message', data: 'line one\nline two' },
  ]);
});
