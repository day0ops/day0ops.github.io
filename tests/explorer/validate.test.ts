import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CAST_EDGES,
  CAST_GROUPS,
  CAST_NODES,
  WHICH_FLOW_WHEN,
} from '../../src/explorer/overview.ts';
import { ALL_STACKS } from '../../src/explorer/stack.ts';
import { validateChapters, validateOverview } from '../../src/explorer/validate.ts';
import type { ChapterContent, ChapterDef, Step } from '../../src/explorer/types.ts';

const GLOSSARY = { iss: 'issuer', sub: 'subject', custom: 'custom term' };

function step(over: Partial<Step> = {}): Step {
  return {
    from: 'a',
    to: 'b',
    kind: 'request',
    title: 'Step',
    narration: 'Joe asks.',
    inPlay: ['t1'],
    yamlLines: [1, 2],
    ...over,
  };
}

function content(): ChapterContent {
  return {
    flow: 'f',
    whenToUse: 'w',
    status: [],
    lanes: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    tokens: [
      {
        id: 't1',
        name: 'T',
        issuer: 'idp',
        issuerLabel: 'idp',
        type: 'access',
        format: 'jwt',
        claims: [{ key: 'iss', value: 'x' }],
      },
      {
        id: 't2',
        name: 'T',
        issuer: 'gw',
        issuerLabel: 'gw',
        type: 'access',
        format: 'jwt',
        claims: [{ key: 'sub', value: 'y' }],
        derivedFrom: 't1',
      },
    ],
    variants: [
      { id: 'v', label: 'V', steps: [step(), step({ from: 'b', to: 'b', kind: 'internal' })] },
    ],
    callouts: [],
    yaml: { title: 'y', text: 'a: 1\nb: 2\nc: 3\n' },
    sources: [{ label: 's', url: 'https://example.com' }],
  };
}

function chapter(mutate: (c: ChapterContent) => void = () => {}, over: Partial<ChapterDef> = {}) {
  return {
    slug: 'demo',
    n: 0,
    title: 'Demo',
    build: () => {
      const c = content();
      mutate(c);
      return c;
    },
    ...over,
  } satisfies ChapterDef;
}

// With the fixture as chapter 0, these make the ten chapters the validator requires.
const OTHERS = Array.from({ length: 9 }, (_, i) =>
  chapter(() => {}, { slug: `other-${i + 1}`, n: i + 1 }),
);

function run(mutate: (c: ChapterContent) => void) {
  return validateChapters([chapter(mutate), ...OTHERS], GLOSSARY);
}

function assertMessage(messages: string[], ...parts: string[]) {
  assert.ok(
    messages.some((m) => m.startsWith('demo [okta/aws] ') && parts.every((p) => m.includes(p))),
    `expected message with ${parts.join(', ')} in:\n${messages.join('\n')}`,
  );
}

test('valid fixture has no messages', () => {
  assert.deepEqual(
    run(() => {}),
    [],
  );
});

test('reports each stack', () => {
  const messages = run((c) => (c.variants = []));
  assert.equal(messages.length, ALL_STACKS.length);
});

test('rejects duplicate and invalid slugs', () => {
  assertMessage(
    validateChapters([chapter(), chapter(() => {}, { n: 2 })], GLOSSARY),
    'duplicate slug',
    'demo',
  );
  const bad = validateChapters([chapter(() => {}, { slug: 'Bad_Slug' })], GLOSSARY);
  assert.ok(bad.some((m) => m.startsWith('Bad_Slug [okta/aws] ') && m.includes('invalid slug')));
});

test('requires exactly chapters 0 to 9', () => {
  const book = [chapter(), ...OTHERS];
  assert.deepEqual(
    validateChapters(
      book.filter((c) => c.n !== 4),
      GLOSSARY,
    ),
    ['chapters missing n 4'],
  );
  const extra = chapter(() => {}, { slug: 'extra', n: 10 });
  assert.ok(
    validateChapters([...book, extra], GLOSSARY).some(
      (m) => m.startsWith('extra [okta/aws] ') && m.includes('n 10 is outside 0-9'),
    ),
  );
});

test('rejects duplicate and descending n', () => {
  const a = chapter(() => {}, { slug: 'a', n: 2 });
  const b = chapter(() => {}, { slug: 'b', n: 2 });
  const c = chapter(() => {}, { slug: 'c', n: 1 });
  assert.ok(validateChapters([a, b], GLOSSARY).some((m) => m.includes('duplicate n 2')));
  assert.ok(validateChapters([a, c], GLOSSARY).some((m) => m.includes('n 1 is out of order')));
});

test('reports a throwing build', () => {
  const broken = chapter(() => {
    throw new Error('boom');
  });
  assertMessage(validateChapters([broken], GLOSSARY), 'boom');
});

test('rejects duplicate lane, token and variant ids', () => {
  assertMessage(
    run((c) => c.lanes.push({ id: 'a', label: 'A2' })),
    'duplicate lane id',
    'a',
  );
  assertMessage(
    run((c) => c.tokens.push({ ...c.tokens[0]!, id: 't1' })),
    'duplicate token id',
    't1',
  );
  assertMessage(
    run((c) => c.variants.push({ id: 'v', label: 'V2', steps: [step()] })),
    'duplicate variant id',
    'v',
  );
});

test('requires a variant with a step', () => {
  assertMessage(
    run((c) => (c.variants = [])),
    'no variants',
  );
  assertMessage(
    run((c) => (c.variants[0]!.steps = [])),
    'variant v has no steps',
  );
});

test('rejects steps between unknown lanes', () => {
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.to = 'ghost')),
    'ghost',
  );
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.from = 'phantom')),
    'phantom',
  );
});

test('requires the agentgateway lane to use the gateway id', () => {
  assertMessage(
    run((c) => (c.lanes[1]!.label = 'agentgateway')),
    'lane b',
    'gateway',
  );
  assert.deepEqual(
    run((c) => {
      c.lanes.push({ id: 'gateway', label: 'agentgateway' });
    }),
    [],
  );
});

test('requires internal iff from equals to', () => {
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.kind = 'internal')),
    'kind internal',
  );
  assertMessage(
    run((c) => (c.variants[0]!.steps[1]!.kind = 'request')),
    'kind request',
  );
});

test('resolves inPlay, inspect.token and derivedFrom', () => {
  assertMessage(
    run((c) => c.variants[0]!.steps[0]!.inPlay.push('nope')),
    'inPlay',
    'nope',
  );
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.inspect = { token: 'missing' })),
    'inspect',
    'missing',
  );
  assertMessage(
    run((c) => (c.tokens[1]!.derivedFrom = 'orphan')),
    'derivedFrom',
    'orphan',
  );
});

test('requires glossary terms, honouring term over key', () => {
  assertMessage(
    run((c) => c.tokens[0]!.claims.push({ key: 'zzz', value: 1 })),
    'zzz',
  );
  assert.deepEqual(
    run((c) => c.tokens[0]!.claims.push({ key: 'zzz', value: 1, term: 'custom' })),
    [],
  );
  assertMessage(
    run((c) => c.tokens[0]!.claims.push({ key: 'iss', value: 1, term: 'unknownterm' })),
    'unknownterm',
  );
});

test('checks yamlLines against the chapter yaml', () => {
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.yamlLines = [0, 2])),
    'yamlLines',
  );
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.yamlLines = [1, 4])),
    'yamlLines',
    '1-3',
  );
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.yamlLines = [3, 2])),
    'yamlLines',
  );
});

test('checks yamlLines against the variant yaml override', () => {
  const ok = run((c) => {
    c.variants[0]!.yaml = { title: 'v', text: 'a\nb\nc\nd\ne' };
    c.variants[0]!.steps[0]!.yamlLines = [4, 5];
  });
  assert.deepEqual(ok, []);
  assertMessage(
    run((c) => {
      c.variants[0]!.yaml = { title: 'v', text: 'a' };
      c.variants[0]!.steps[0]!.yamlLines = [1, 2];
    }),
    'yamlLines',
    '1-1',
  );
});

test('requires https sources', () => {
  assertMessage(
    run((c) => (c.sources[0]!.url = 'http://example.com/x')),
    'http://example.com/x',
  );
});

test('rejects leaked internals and banned punctuation', () => {
  // Built from fragments so the leak patterns never appear literally in the repo.
  const port = ['77', '77'].join('');
  const clusterHost = ['x', 'svc', 'cluster', 'local'].join('.');
  const connectorUri = ['solo', 'connector://x'].join('-');
  const narrate = (text: string) => (c: ChapterContent) =>
    (c.variants[0]!.steps[0]!.narration = text);
  assertMessage(run(narrate('a \u2014 b')), 'leak', 'u2014');
  assertMessage(run(narrate('token T3 here')), 'leak');
  assertMessage(run(narrate(`host:${port}`)), 'leak');
  assertMessage(run(narrate(clusterHost)), 'leak');
  assertMessage(run(narrate(connectorUri)), 'leak');
  assertMessage(run(narrate('see crates/foo')), 'leak');
  assertMessage(run(narrate('Bob asks')), 'leak');
  assert.deepEqual(run(narrate(`T6 and Bobby on port ${port}9`)), []);
});

test('rejects private repository and directory names, which the validator never spells out', () => {
  // Built from fragments, as in the validator.
  const names = [['agentgateway', 'enterprise'].join('-'), ['ent', 'controller'].join('-')];
  const validator = readFileSync(
    new URL('../../src/explorer/validate.ts', import.meta.url),
    'utf8',
  );
  for (const name of names) {
    assertMessage(
      run((c) => (c.variants[0]!.steps[0]!.narration = `see ${name}/x`)),
      'leak',
    );
    assert.ok(!validator.includes(name), name);
  }
});

test('leak messages quote the offending text with context', () => {
  const messages = run((c) => (c.variants[0]!.steps[0]!.narration = 'as T3 here'));
  assertMessage(messages, 'leak: "...', 'as T3 here', '\\bT[1-5]\\b');
});

test('scans chapter titles and glossary values for leaks', () => {
  const titled = validateChapters([chapter(() => {}, { title: 'Bob signs in' })], GLOSSARY);
  assertMessage(titled, 'leak', 'Bob');
  const glossary = validateChapters([chapter()], { ...GLOSSARY, iss: 'issuer \u2014 here' });
  assert.ok(glossary.some((m) => m.startsWith('glossary [iss] leak')));
});

test('scans the overview data for leaks', () => {
  assert.deepEqual(validateOverview({ WHICH_FLOW_WHEN, CAST_GROUPS, CAST_NODES, CAST_EDGES }), []);
  const messages = validateOverview({ rows: [{ situation: 'Bob asks' }] });
  assert.ok(
    messages.some((m) => m.startsWith('overview leak') && m.includes('Bob')),
    messages[0],
  );
});

test('reports reversed yamlLines distinctly', () => {
  assertMessage(
    run((c) => (c.variants[0]!.steps[0]!.yamlLines = [3, 2])),
    '3-2 is reversed',
  );
});
