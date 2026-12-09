// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

// https://astro.build/config
export default defineConfig({
  site: "https://anderscan.github.io",
  base: "/sarhad",
  devToolbar: {
    enabled: false,
  },
  integrations: [
    starlight({
      title: "sarhad",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/AndersCan/sarhad" }],
      sidebar: [
        { label: "Start", items: [{ label: "Getting started", slug: "getting-started" }] },
        {
          label: "Use",
          items: [
            { label: "Scopes", slug: "scopes" },
            { label: "Check report", slug: "check-report" },
          ],
        },
        {
          label: "Commands",
          items: [
            { label: "Rebase", slug: "rebase" },
            { label: "Split", slug: "split" },
          ],
        },
        { label: "Reference", items: [{ label: "How it works", slug: "how-it-works" }] },
      ],
    }),
  ],
});
