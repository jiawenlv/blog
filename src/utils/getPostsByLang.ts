import type { CollectionEntry } from "astro:content";
import type { Lang } from "@/i18n/ui";

export function getPostsByLang(
  posts: CollectionEntry<"blog">[],
  lang: Lang
) {
  return posts.filter(post => (post.data.lang ?? "zh") === lang);
}

export function getProjectsByLang(
  projects: CollectionEntry<"projects">[],
  lang: Lang
) {
  return projects.filter(project => (project.data.lang ?? "zh") === lang);
}
