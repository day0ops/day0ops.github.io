import { ALL_STACKS } from './stack.ts';
import { GATEWAY_LANE } from './types.ts';
import type { ChapterContent, ChapterDef, Stack } from './types.ts';

// Built from fragments so this public file never spells out private names.
const PRIVATE_PATHS = [
  ['ent', 'controller'].join('-'),
  'crates/',
  ['agentgateway', 'enterprise'].join('-'),
];

// Internal details and banned punctuation must never reach the public site.
const LEAK_PATTERNS: RegExp[] = [
  /\u2014/,
  /:777[78]\b/,
  /svc\.cluster\.local/,
  /solo-connector:\/\//,
  new RegExp(PRIVATE_PATHS.join('|')),
  /\bT[1-5]\b/,
  /\bBob\b/,
];

/** Returns one message per leak pattern found, quoting the match with surrounding context. */
function findLeaks(text: string): string[] {
  const messages: string[] = [];
  for (const pattern of LEAK_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const start = Math.max(0, match.index - 20);
    const end = Math.min(text.length, match.index + match[0].length + 20);
    messages.push(`leak: "...${text.slice(start, end)}..." matches ${pattern.source}`);
  }
  return messages;
}

/**
 * Scans the overview's data, which the page shows as text, for leaks.
 * @param overview the overview's guide rows and cast.
 * @returns one message per leak, prefixed `overview`; empty when clean.
 */
export function validateOverview(overview: unknown): string[] {
  return findLeaks(JSON.stringify(overview)).map((e) => `overview ${e}`);
}

function duplicates(ids: string[]): string[] {
  return ids.filter((id, i) => ids.indexOf(id) !== i);
}

function checkContent(content: ChapterContent, glossary: Record<string, string>): string[] {
  const errors: string[] = [];
  const laneIds = content.lanes.map((l) => l.id);
  const tokenIds = new Set(content.tokens.map((t) => t.id));
  const lanes = new Set(laneIds);

  for (const id of new Set(duplicates(laneIds))) errors.push(`duplicate lane id ${id}`);
  for (const lane of content.lanes) {
    if (lane.label === 'agentgateway' && lane.id !== GATEWAY_LANE) {
      errors.push(`lane ${lane.id} is agentgateway but its id is not ${GATEWAY_LANE}`);
    }
  }
  for (const id of new Set(duplicates(content.tokens.map((t) => t.id)))) {
    errors.push(`duplicate token id ${id}`);
  }
  for (const id of new Set(duplicates(content.variants.map((v) => v.id)))) {
    errors.push(`duplicate variant id ${id}`);
  }
  if (content.variants.length === 0) errors.push('no variants');

  for (const token of content.tokens) {
    if (token.derivedFrom !== undefined && !tokenIds.has(token.derivedFrom)) {
      errors.push(`token ${token.id} derivedFrom unknown token ${token.derivedFrom}`);
    }
    for (const claim of token.claims) {
      const term = claim.term ?? claim.key;
      if (!(term in glossary)) errors.push(`token ${token.id} claim term ${term} not in glossary`);
    }
  }

  for (const variant of content.variants) {
    if (variant.steps.length === 0) errors.push(`variant ${variant.id} has no steps`);
    const yaml = variant.yaml ?? content.yaml;
    const lineCount = yaml.text.replace(/\n$/, '').split('\n').length;
    variant.steps.forEach((step, i) => {
      const where = `variant ${variant.id} step ${i}`;
      if (!lanes.has(step.from)) errors.push(`${where} from unknown lane ${step.from}`);
      if (!lanes.has(step.to)) errors.push(`${where} to unknown lane ${step.to}`);
      if ((step.kind === 'internal') !== (step.from === step.to)) {
        errors.push(`${where} kind ${step.kind} does not match lanes ${step.from} to ${step.to}`);
      }
      for (const id of step.inPlay) {
        if (!tokenIds.has(id)) errors.push(`${where} inPlay unknown token ${id}`);
      }
      if (step.inspect && 'token' in step.inspect && !tokenIds.has(step.inspect.token)) {
        errors.push(`${where} inspect unknown token ${step.inspect.token}`);
      }
      if (step.yamlLines) {
        const [start, end] = step.yamlLines;
        if (start > end) errors.push(`${where} yamlLines ${start}-${end} is reversed`);
        else if (start < 1 || end > lineCount) {
          errors.push(`${where} yamlLines ${start}-${end} outside 1-${lineCount}`);
        }
      }
    });
  }

  for (const source of content.sources) {
    if (!source.url.startsWith('https://')) errors.push(`source url ${source.url} is not https`);
  }

  errors.push(...findLeaks(JSON.stringify(content)));
  return errors;
}

/** The explorer has exactly this many chapters, numbered from 0. */
const CHAPTER_COUNT = 10;

/**
 * Validates chapter data for every IdP and cloud combination, and that the chapters are numbered
 * exactly 0 to 9.
 * @param chapters Chapter definitions in display order.
 * @param glossary Claim definitions, keyed by term.
 * @returns Messages prefixed `<slug> [<idp>/<cloud>]`, `glossary [<term>]` or `chapters`; empty
 *   when everything is valid.
 */
export function validateChapters(
  chapters: ChapterDef[],
  glossary: Record<string, string>,
): string[] {
  const messages: string[] = [];
  const slugs = chapters.map((c) => c.slug);

  chapters.forEach((chapter, index) => {
    for (const stack of ALL_STACKS) {
      const prefix = `${chapter.slug} [${stack.idp}/${stack.cloud}]`;
      const report = (errors: string[]) => {
        for (const e of errors) messages.push(`${prefix} ${e}`);
      };

      const chapterErrors: string[] = [];
      if (!/^[a-z0-9-]+$/.test(chapter.slug)) chapterErrors.push(`invalid slug ${chapter.slug}`);
      if (slugs.indexOf(chapter.slug) !== index) {
        chapterErrors.push(`duplicate slug ${chapter.slug}`);
      }
      const earlier = chapters.slice(0, index);
      if (!Number.isInteger(chapter.n) || chapter.n < 0 || chapter.n >= CHAPTER_COUNT) {
        chapterErrors.push(`n ${chapter.n} is outside 0-${CHAPTER_COUNT - 1}`);
      }
      if (earlier.some((c) => c.n === chapter.n)) chapterErrors.push(`duplicate n ${chapter.n}`);
      else if (earlier.some((c) => c.n > chapter.n)) {
        chapterErrors.push(`n ${chapter.n} is out of order`);
      }
      report(chapterErrors);
      if (stack === ALL_STACKS[0]) report(findLeaks(chapter.title));

      let content: ChapterContent;
      try {
        content = chapter.build(stack as Stack);
      } catch (err) {
        report([`build threw: ${err instanceof Error ? err.message : String(err)}`]);
        continue;
      }
      report(checkContent(content, glossary));
    }
  });
  for (let n = 0; n < CHAPTER_COUNT; n++) {
    if (!chapters.some((c) => c.n === n)) messages.push(`chapters missing n ${n}`);
  }
  for (const [term, text] of Object.entries(glossary)) {
    for (const e of findLeaks(text)) messages.push(`glossary [${term}] ${e}`);
  }
  return messages;
}
