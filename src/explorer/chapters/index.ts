import type { ChapterDef } from '../types.ts';
import { signIn } from './00-sign-in.ts';
import { spiffe } from './01-spiffe.ts';
import { xaa } from './06-xaa.ts';

/** All chapters in display order. */
export const CHAPTERS: ChapterDef[] = [signIn, spiffe, xaa];
