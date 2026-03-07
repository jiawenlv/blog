import rss from "@astrojs/rss";
import { getCollection } from "astro:content";
import { getPath } from "@/utils/getPath";
import getSortedPosts from "@/utils/getSortedPosts";
import { getPostsByLang } from "@/utils/getPostsByLang";
import { getLocalizedPath } from "@/i18n/utils";
import { SITE } from "@/config";
import { useTranslations } from "@/i18n/utils";

export async function GET() {
  const t = useTranslations("en");
  const posts = await getCollection("blog");
  const enPosts = getPostsByLang(posts, "en");
  const sortedPosts = getSortedPosts(enPosts);
  return rss({
    title: t("site.title"),
    description: t("site.desc"),
    site: SITE.website,
    items: sortedPosts.map(({ data, id, filePath }) => ({
      link: getLocalizedPath(getPath(id, filePath), "en"),
      title: data.title,
      description: data.description,
      pubDate: new Date(data.modDatetime ?? data.pubDatetime),
    })),
  });
}
