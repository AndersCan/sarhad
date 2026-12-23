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
            "sarhad supports parallel coding agents in one shared git working tree: it checks their scopes against each other, cuts work and reviews into chunks an agent can hold, and afterwards lists what changed, entity by entity, flagging every change no agent was scoped to make.",
          details: [
            "Fence a parallel agent run with sarhad (Node.js 22.18 or later):",
            "",
            "1. `npm install -g sarhad`",
            "2. Write one `.scopes/<agent>.yaml` per agent, then run `sarhad scopes .`: exit 1 means two agents' scopes collide.",
            "3. `sarhad start .` before the agents run. To hand out work, `sarhad split implement . --max-tokens <n> --out ../plan` writes a brief and a scope per chunk (add `--path <glob>` to keep it to files no scope covers yet): copy each scope to `.scopes/<agent>.yaml` and run `sarhad start .` again to record it.",
            "4. `sarhad check .` after. Exit 1 means a CREEP (an edit no scope allows), a new compiler error, or a scope ERROR on a file the base does not hold yet.",
            "5. `sarhad split review . --max-tokens <n>` cuts the diff into review chunks by tier; `sarhad split conflict` cuts merge conflicts; `sarhad rebase <onto> .` moves the base after a rebase.",
          ].join("\n"),
          /** Pages sort by name otherwise, which puts "What sarhad is" and the workflow last. */
          promote: ["what", "getting-started", "workflow", "scopes", "report", "rebase", "split", "how-it-works"],
          customSelectors: { all: [".sl-anchor-link"] },
        }),
      ],
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/AndersCan/sarhad" }],
      sidebar: [
        {
          label: "Start",
          items: [
            { label: "What sarhad is", slug: "what" },
            { label: "Getting started", slug: "getting-started" },
            { label: "The swarm workflow", slug: "workflow" },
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
