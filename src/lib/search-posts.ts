import { getCollection } from 'astro:content';

export interface SearchPost {
  title: string;
  href: string;
  date: string;
  tags: string[];
}

/**
 * Builds the search index entries for the SearchModal.
 * @returns Published posts, newest first, in the shape SearchModal expects.
 */
export async function getSearchPosts(): Promise<SearchPost[]> {
  const posts = (await getCollection('blog', (p) => !p.data.draft)).sort(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf(),
  );
  return posts.map((p) => ({
    title: p.data.title,
    href: `/blog/${p.id}/`,
    date: p.data.date.toLocaleDateString('en-NZ', { month: 'short', year: 'numeric' }),
    tags: p.data.tags ?? [],
  }));
}
