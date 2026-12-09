import { defineCollection } from "astro:content";
import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";
import { z } from "astro/zod";

const aiBadge = { text: "🤖", variant: "default", class: "ai-badge" } as const;

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: (context) =>
      docsSchema({ extend: z.object({ author: z.enum(["ai", "human"]).default("ai") }) })(
        context,
      ).transform((page) =>
        page.author === "ai" && page.sidebar.badge === undefined
          ? { ...page, sidebar: { ...page.sidebar, badge: aiBadge } }
          : page,
      ),
  }),
};
