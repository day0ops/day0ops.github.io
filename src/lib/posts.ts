/** A tag and the number of posts that use it. */
export interface TagCount {
  tag: string;
  count: number;
}

/**
 * Counts how many posts use each tag.
 * @param posts Posts exposing `data.tags`.
 * @returns One entry per tag, sorted by tag name with `localeCompare`.
 */
export function countTags(posts: ReadonlyArray<{ data: { tags: readonly string[] } }>): TagCount[] {
  const counts = new Map<string, number>();
  for (const post of posts) {
    for (const tag of post.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]) => ({ tag, count }));
}

/**
 * Orders tags for display, most used first.
 * @param tags Tag counts, left unchanged.
 * @returns A new array sorted by count descending, then tag name ascending.
 */
export function byPopularity(tags: readonly TagCount[]): TagCount[] {
  return [...tags].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats a post date as day, three-letter month and year, such as `25 Mar 2026`.
 * @param date The post date.
 * @returns The formatted date, computed in UTC so the build machine's timezone and ICU data cannot change it.
 */
export function formatPostDate(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
