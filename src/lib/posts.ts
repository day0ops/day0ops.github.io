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
