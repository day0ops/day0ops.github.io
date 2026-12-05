import type { ChapterDef } from '../types.ts';
import { signIn } from './00-sign-in.ts';
import { spiffe } from './01-spiffe.ts';
import { brokered } from './02-brokered.ts';
import { delegation } from './03-delegation.ts';
import { multiHop } from './04-multi-hop.ts';
import { wimse } from './05-wimse.ts';
import { xaa } from './06-xaa.ts';
import { storedToken } from './07-stored-token.ts';
import { connectors } from './08-connectors.ts';
import { models } from './09-models.ts';

/** All chapters in display order. */
export const CHAPTERS: ChapterDef[] = [
  signIn,
  spiffe,
  brokered,
  delegation,
  multiHop,
  wimse,
  xaa,
  storedToken,
  connectors,
  models,
];
