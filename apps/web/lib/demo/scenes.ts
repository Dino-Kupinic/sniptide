// The demo screens worth showing off, one per feature, each at a fixed address so a post or a
// screenshot can link straight to it. `scripts/capture-demo-scenes.ts` screenshots every scene.
// On a demo instance, /demo?next=<path> signs a visitor in and opens the scene.

export interface DemoScene {
  id: string
  // What the scene shows, as a full sentence for a post or an alt text.
  caption: string
  path: string
  // The accessible name of a button to press before the screenshot, such as a side panel row.
  open?: string
}

export const DEMO_SCENES: DemoScene[] = [
  {
    id: "dashboard",
    caption: "The dashboard shows recent pastes, views and connected agents.",
    path: "/dashboard",
  },
  {
    id: "editor",
    caption: "The editor sets visibility, expiry and protection before you share.",
    path: "/new",
  },
  {
    id: "burn-after-read",
    caption: "A burn-after-read link asks before it shows the paste once and deletes it.",
    path: "/demo-burn",
  },
  {
    id: "password",
    caption: "A password-protected link opens only for people who know the password.",
    path: "/demo-locked",
  },
  {
    id: "revisions",
    caption: "Every edit is kept as a revision you can compare or restore.",
    path: "/pastes/demo-revisions",
    open: "Revisions",
  },
  {
    id: "markdown",
    caption: "Markdown files render with tables, task lists and highlighted code.",
    path: "/demo-readme",
  },
  {
    id: "gist-import",
    caption: "Gists come in with their files and keep a note of where they came from.",
    path: "/pastes/demo-gist",
  },
  {
    id: "analytics",
    caption: "Analytics shows how often each paste was read.",
    path: "/analytics",
  },
]

// The link that signs a visitor in to the demo and opens the scene.
export function demoSceneUrl(origin: string, scene: DemoScene) {
  return `${origin.replace(/\/$/, "")}/demo?next=${encodeURIComponent(scene.path)}`
}
