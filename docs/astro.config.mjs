// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import starlightLlmsTxt from "starlight-llms-txt";

export default defineConfig({
  site: "https://anderscan.github.io",
  base: "/sarhad",
  devToolbar: { enabled: false },
  integrations: [
    sitemap(),
    starlight({
      title: "sarhad",
      favicon: "/favicon.svg",
      customCss: ["./src/styles/theme.css"],
      plugins: [
        starlightLlmsTxt({
          projectName: "sarhad",
          description:
            "sarhad is a change report for after parallel coding agents worked in one shared git working tree: it lists what changed, entity by entity, and flags every change no agent was scoped to make.",
          details: [
            "Fence a parallel agent run with sarhad (Node.js 22.18 or later):",
            "",
            "1. `npm install -g https://github.com/AndersCan/sarhad/releases/latest/download/sarhad.tgz`",
            "2. Write one `.scopes/<agent>.yaml` per agent, then run `sarhad scopes .`: exit 1 means two agents' scopes collide.",
            "3. `sarhad start .` before the agents run; `sarhad check .` after. Exit 1 means a CREEP (an edit no scope allows) or a new compiler error.",
          ].join("\n"),
        }),
      ],
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/AndersCan/sarhad" }],
      sidebar: [
        {
          label: "Start",
          items: [
            { label: "What sarhad is", slug: "index" },
            { label: "Getting started", slug: "getting-started" },
          ],
        },
        {
          label: "Reference",
          items: [
            { label: "Scopes", slug: "scopes" },
            { label: "The report", slug: "report" },
            { label: "Rebase", slug: "rebase" },
            { label: "Split", slug: "split" },
            { label: "How it works", slug: "how-it-works" },
          ],
        },
      ],
    }),
  ],
});
