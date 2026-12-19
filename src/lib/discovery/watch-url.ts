/**
 * Path helpers for keeping the watch view and the browser URL in step.
 *
 * The SEO routes already own the canonical shapes (`/movie/<slug>`,
 * `/series/<slug>`, `/series/<slug>/ep-N`); these two helpers only decide
 * whether a navigation is an episode change inside one title (replace) or a
 * move to a different title (push, so Back returns to the previous page).
 */
export function stripEpisode(path: string): string {
  return path.replace(/\/ep-\d+$/, "");
}

export function sameTitlePath(current: string, target: string): boolean {
  return stripEpisode(current) === stripEpisode(target);
}
