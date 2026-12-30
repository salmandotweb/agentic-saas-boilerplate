/**
 * The public documentation, in reading order: the docs nav lists the pages
 * that are not concepts in this order, and each page's footer links the one
 * after it. A page is a row here plus, unless it is drawn from code, an MDX
 * file under `content/docs` at its slug (scope 09).
 */
export const DOC_PAGES = [
  {
    slug: "",
    title: "Documentation",
    description: "Set up your workspace and connect your tools.",
  },
  {
    slug: "quickstart",
    title: "Quickstart",
    description: "Sign up, invite a teammate and create a project.",
  },
  {
    slug: "concepts",
    title: "Concepts",
    description: "The parts of a workspace and how they fit together.",
  },
  {
    slug: "concepts/workspace",
    title: "Workspace",
    description: "Your team, its projects and its plan.",
  },
  {
    slug: "concepts/plan",
    title: "Plan",
    description: "What each plan includes, and how to change it.",
  },
  {
    slug: "concepts/member",
    title: "Member",
    description: "A person in your workspace, with a role.",
  },
  {
    slug: "concepts/project",
    title: "Project",
    description: "One piece of your team's work, active or archived.",
  },
  {
    slug: "concepts/ai-generation",
    title: "AI generation",
    description: "Text an AI model writes for your team.",
  },
  {
    slug: "concepts/ai-chat",
    title: "AI chat",
    description: "Conversations with an AI model, shared by your team.",
  },
  {
    slug: "concepts/audit-log",
    title: "Audit log",
    description: "Who changed what in your workspace, and when.",
  },
  {
    slug: "concepts/service-token",
    title: "Service token",
    description: "A key that lets a script or tool use the API.",
  },
  {
    slug: "using-the-api",
    title: "Use the API",
    description: "Make your first request with a service token.",
  },
  {
    slug: "api",
    title: "API reference",
    description: "Every endpoint, with its inputs and responses.",
  },
] as const

export type DocPage = (typeof DOC_PAGES)[number]
