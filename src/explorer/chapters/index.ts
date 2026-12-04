import type { ChapterDef } from '../types.ts';
import { signIn } from './00-sign-in.ts';
import { spiffe } from './01-spiffe.ts';
import { brokered } from './02-brokered.ts';
import { xaa } from './06-xaa.ts';
import { storedToken } from './07-stored-token.ts';

/** All chapters in display order. */
export const CHAPTERS: ChapterDef[] = [signIn, spiffe, brokered, xaa, storedToken];
