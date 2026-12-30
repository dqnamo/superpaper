/**
 * Sample workspaces for the homepage's use cases (use-cases.tsx):
 * one per use case, each a few tables of made-up rows. Columns say how
 * their cells render: plain text, muted text, tags (comma-separated) or a
 * status badge.
 */

import {
  AlertCircleIcon,
  BookmarkIcon,
  BriefcaseJobIcon,
  BulbOnIcon,
  CheckTickCircleIcon,
  CurrencySignDollarIcon,
  File02Icon,
  FileIcon,
  FilterHorizontalIcon,
  GraphTrendLineUpwardIcon,
  Package01Icon,
  PencilEditIcon,
  PhoneIcon,
  PlayCircleIcon,
  SearchBigIcon,
  SendPlaneHorizontalIcon,
  SparkleAi01Icon,
  TagIcon,
  UserIcon,
  WalletIcon,
} from "@pikaicons/core-free";
import type { PikaIcon } from "@pikaicons/react";
import type { ComponentProps } from "react";
import {
  cluster,
  code,
  columns,
  growth,
  network,
  type Pattern,
  pair,
  rings,
  text,
} from "./card-patterns";

export type ColumnKind = "text" | "muted" | "tags" | "status";

export type SampleColumn = { label: string; kind?: ColumnKind };

export type SampleTable = {
  name: string;
  icon: ComponentProps<typeof PikaIcon>["icon"];
  columns: SampleColumn[];
  rows: string[][];
};

export type UseCase = {
  label: string;
  emoji: string;
  /** Its card's background; the text on it is white. */
  color: string;
  /** The same colour, for the icons on its tables' tabs. */
  iconColor: string;
  /** Its card's picture. */
  pattern: Pattern;
  tables: SampleTable[];
};

/** Status badge colours, by status. Anything not listed is grey. */
export const STATUS_TONES: Record<string, "blue" | "green" | "red"> = {
  "In progress": "blue",
  Drafting: "blue",
  Editing: "blue",
  Reading: "blue",
  Running: "blue",
  Interviewing: "blue",
  Screening: "blue",
  "In review": "blue",
  Negotiating: "blue",
  Proposal: "blue",
  Contacted: "blue",
  "Follow up": "blue",
  Done: "green",
  Published: "green",
  Read: "green",
  Replicated: "green",
  Offer: "green",
  Hired: "green",
  Fixed: "green",
  Shipped: "green",
  Won: "green",
  Committed: "green",
  Confirmed: "green",
  Blocked: "red",
  Rejected: "red",
  Lost: "red",
  Critical: "red",
  Passed: "red",
  Failed: "red",
};

export const USE_CASES: UseCase[] = [
  {
    label: "For you",
    emoji: "🙋",
    color: "bg-accent-9",
    iconColor: "text-accent-9",
    pattern: cluster,
    tables: [
      {
        name: "Notes",
        icon: FileIcon,
        columns: [
          { label: "title" },
          { label: "tags", kind: "tags" },
          { label: "tasks", kind: "muted" },
          { label: "updatedAt", kind: "muted" },
        ],
        rows: [
          ["Quarterly planning", "planning, work", "3", "Today"],
          ["Ideas for the landing page", "design", "2", "Today"],
          ["Call notes with Sam", "people, work", "1", "Yesterday"],
          ["Trip to Lisbon", "travel", "4", "Dec 5"],
          ["Reading list", "books", "0", "Dec 4"],
          ["Weekly review", "work", "2", "Dec 1"],
          ["Recipes to try", "home", "0", "Nov 29"],
          ["Thinking in Systems", "books", "0", "Nov 26"],
          ["Garden plan", "home", "1", "Nov 22"],
          ["Gift ideas", "people", "0", "Nov 20"],
          ["Hiring plan", "work", "5", "Nov 18"],
        ],
      },
      {
        name: "Tasks",
        icon: CheckTickCircleIcon,
        columns: [
          { label: "title" },
          { label: "status", kind: "status" },
          { label: "dueAt", kind: "muted" },
          { label: "note", kind: "muted" },
        ],
        rows: [
          ["Draft Q1 roadmap", "In progress", "Dec 9", "Quarterly planning"],
          ["Book flights", "To do", "Dec 12", "Trip to Lisbon"],
          [
            "Pick the landing font",
            "Done",
            "Dec 6",
            "Ideas for the landing page",
          ],
          ["Send Sam the deck", "Done", "Dec 5", "Call notes with Sam"],
          ["Renew passport", "To do", "Jan 3", "Trip to Lisbon"],
          ["Write job post", "In progress", "Dec 10", "Hiring plan"],
          ["Order seeds", "To do", "Feb 1", "Garden plan"],
          ["Wrap gifts", "To do", "Dec 20", "Gift ideas"],
          ["Find a hotel", "To do", "Dec 14", "Trip to Lisbon"],
        ],
      },
      {
        name: "Tags",
        icon: TagIcon,
        columns: [
          { label: "name", kind: "tags" },
          { label: "notes", kind: "muted" },
          { label: "tasks", kind: "muted" },
          { label: "createdAt", kind: "muted" },
        ],
        rows: [
          ["work", "4", "6", "Oct 2"],
          ["planning", "1", "2", "Oct 2"],
          ["books", "3", "0", "Oct 9"],
          ["design", "1", "1", "Oct 14"],
          ["people", "2", "1", "Oct 21"],
          ["home", "2", "1", "Nov 3"],
          ["travel", "1", "3", "Nov 11"],
        ],
      },
    ],
  },
  {
    label: "For founders",
    emoji: "🚀",
    color: "bg-orange-600",
    iconColor: "text-orange-600",
    pattern: growth,
    tables: [
      {
        name: "Investors",
        icon: WalletIcon,
        columns: [
          { label: "name" },
          { label: "firm", kind: "muted" },
          { label: "stage", kind: "status" },
          { label: "check", kind: "muted" },
          { label: "lastContact", kind: "muted" },
        ],
        rows: [
          ["Maya Chen", "Northlight Ventures", "Committed", "$500k", "Today"],
          ["Tom Okafor", "Seedcamp", "In review", "$250k", "Yesterday"],
          ["Priya Shah", "Angel", "Committed", "$50k", "Dec 4"],
          ["Lena Fischer", "Atlas Capital", "Follow up", "—", "Dec 2"],
          ["Dan Rivers", "Harbor VC", "Passed", "—", "Nov 30"],
          ["Ana Costa", "Angel", "Contacted", "—", "Nov 28"],
          ["James Park", "Foundry Fund", "Negotiating", "$1M", "Nov 27"],
          ["Sofia Rossi", "Lattice Partners", "Contacted", "—", "Nov 25"],
          ["Ben Adler", "Angel", "Committed", "$25k", "Nov 21"],
          ["Grace Liu", "Kite Ventures", "Follow up", "—", "Nov 19"],
        ],
      },
      {
        name: "Metrics",
        icon: GraphTrendLineUpwardIcon,
        columns: [
          { label: "month" },
          { label: "mrr", kind: "muted" },
          { label: "users", kind: "muted" },
          { label: "churn", kind: "muted" },
          { label: "burn", kind: "muted" },
        ],
        rows: [
          ["December", "$18.4k", "1,204", "2.1%", "$42k"],
          ["November", "$15.9k", "1,051", "2.4%", "$41k"],
          ["October", "$13.2k", "912", "2.9%", "$39k"],
          ["September", "$10.8k", "760", "3.3%", "$38k"],
          ["August", "$8.1k", "604", "3.8%", "$36k"],
          ["July", "$6.0k", "488", "4.1%", "$35k"],
        ],
      },
      {
        name: "Updates",
        icon: SendPlaneHorizontalIcon,
        columns: [
          { label: "title" },
          { label: "status", kind: "status" },
          { label: "sentTo", kind: "muted" },
          { label: "sentAt", kind: "muted" },
        ],
        rows: [
          ["December investor update", "Drafting", "—", "—"],
          ["November investor update", "Published", "14 investors", "Dec 1"],
          ["Seed round closed", "Published", "Everyone", "Nov 14"],
          ["October investor update", "Published", "11 investors", "Nov 2"],
        ],
      },
    ],
  },
  {
    label: "For writers",
    emoji: "✍️",
    color: "bg-violet-500",
    iconColor: "text-violet-500",
    pattern: text,
    tables: [
      {
        name: "Drafts",
        icon: PencilEditIcon,
        columns: [
          { label: "title" },
          { label: "status", kind: "status" },
          { label: "words", kind: "muted" },
          { label: "publication", kind: "muted" },
          { label: "dueAt", kind: "muted" },
        ],
        rows: [
          [
            "The case for slow software",
            "Editing",
            "2,840",
            "Newsletter",
            "Dec 10",
          ],
          ["Notes on a year of running", "Drafting", "1,120", "Blog", "Dec 18"],
          [
            "Why I stopped using folders",
            "Published",
            "1,960",
            "Newsletter",
            "Nov 30",
          ],
          [
            "Interview: a bookbinder",
            "In review",
            "3,400",
            "Magazine",
            "Dec 12",
          ],
          ["Lisbon in four days", "Drafting", "640", "Blog", "Jan 4"],
          ["On deleting things", "Idea", "0", "—", "—"],
          ["Tools I actually use", "Published", "1,480", "Blog", "Nov 12"],
          ["Learning to draw at 35", "Idea", "0", "—", "—"],
          ["The quiet web", "Editing", "2,210", "Newsletter", "Dec 24"],
        ],
      },
      {
        name: "Ideas",
        icon: BulbOnIcon,
        columns: [
          { label: "idea" },
          { label: "tags", kind: "tags" },
          { label: "source", kind: "muted" },
        ],
        rows: [
          ["Software that ages well", "essay, tech", "Shower thought"],
          ["Bookbinding as a metaphor", "essay", "Interview notes"],
          ["Morning pages, a year in", "personal", "Journal"],
          ["The last page of a notebook", "personal", "Walk"],
          ["Maps that lie", "essay, design", "Podcast"],
        ],
      },
      {
        name: "Sources",
        icon: BookmarkIcon,
        columns: [
          { label: "title" },
          { label: "author", kind: "muted" },
          { label: "status", kind: "status" },
        ],
        rows: [
          ["How Buildings Learn", "Stewart Brand", "Read"],
          ["The Shape of Design", "Frank Chimero", "Reading"],
          ["A Pattern Language", "Christopher Alexander", "To read"],
          ["Bird by Bird", "Anne Lamott", "Read"],
        ],
      },
    ],
  },
  {
    label: "For researchers",
    emoji: "🔬",
    color: "bg-emerald-600",
    iconColor: "text-emerald-600",
    pattern: rings,
    tables: [
      {
        name: "Papers",
        icon: File02Icon,
        columns: [
          { label: "title" },
          { label: "authors", kind: "muted" },
          { label: "year", kind: "muted" },
          { label: "status", kind: "status" },
          { label: "topics", kind: "tags" },
        ],
        rows: [
          [
            "Attention Is All You Need",
            "Vaswani et al.",
            "2017",
            "Read",
            "transformers",
          ],
          [
            "Scaling Laws for Neural LMs",
            "Kaplan et al.",
            "2020",
            "Read",
            "scaling",
          ],
          ["Constitutional AI", "Bai et al.", "2022", "Reading", "alignment"],
          ["Chinchilla", "Hoffmann et al.", "2022", "Read", "scaling"],
          ["Toolformer", "Schick et al.", "2023", "To read", "agents, tools"],
          ["ReAct", "Yao et al.", "2022", "Read", "agents"],
          [
            "Sparse Mixture of Experts",
            "Shazeer et al.",
            "2017",
            "To read",
            "architecture",
          ],
          ["LoRA", "Hu et al.", "2021", "Read", "fine-tuning"],
          [
            "Retrieval-Augmented Generation",
            "Lewis et al.",
            "2020",
            "Reading",
            "retrieval",
          ],
          ["Voyager", "Wang et al.", "2023", "To read", "agents"],
        ],
      },
      {
        name: "Experiments",
        icon: FilterHorizontalIcon,
        columns: [
          { label: "name" },
          { label: "status", kind: "status" },
          { label: "metric", kind: "muted" },
          { label: "result", kind: "muted" },
        ],
        rows: [
          ["Baseline, 125M", "Done", "loss", "2.91"],
          ["Longer warmup", "Done", "loss", "2.87"],
          ["LoRA rank 16", "Running", "accuracy", "—"],
          ["Retrieval on", "Replicated", "accuracy", "71.4%"],
          ["No dropout", "Failed", "loss", "diverged"],
          ["Batch 1024", "To do", "loss", "—"],
        ],
      },
      {
        name: "Findings",
        icon: SearchBigIcon,
        columns: [
          { label: "finding" },
          { label: "confidence", kind: "status" },
          { label: "paper", kind: "muted" },
        ],
        rows: [
          ["Warmup matters more than LR peak", "Confirmed", "Experiments"],
          ["Retrieval helps rare facts most", "Confirmed", "RAG"],
          ["Rank 8 is enough for style", "In review", "LoRA"],
        ],
      },
    ],
  },
  {
    label: "For recruiters",
    emoji: "🤝",
    color: "bg-fuchsia-600",
    iconColor: "text-fuchsia-600",
    pattern: pair,
    tables: [
      {
        name: "Candidates",
        icon: UserIcon,
        columns: [
          { label: "name" },
          { label: "role", kind: "muted" },
          { label: "stage", kind: "status" },
          { label: "source", kind: "muted" },
          { label: "nextStep", kind: "muted" },
        ],
        rows: [
          [
            "Aisha Bello",
            "Product designer",
            "Offer",
            "Referral",
            "Send offer letter",
          ],
          [
            "Marco Ruiz",
            "Backend engineer",
            "Interviewing",
            "LinkedIn",
            "System design, Thu",
          ],
          [
            "Hannah Wright",
            "Product designer",
            "Screening",
            "Inbound",
            "Portfolio review",
          ],
          [
            "Kenji Sato",
            "Backend engineer",
            "Hired",
            "Referral",
            "Start Jan 6",
          ],
          [
            "Olivia Brown",
            "Head of sales",
            "Interviewing",
            "Agency",
            "Founder chat, Fri",
          ],
          ["Noah Kim", "Backend engineer", "Rejected", "Inbound", "—"],
          [
            "Ella Novak",
            "Data scientist",
            "Screening",
            "LinkedIn",
            "Phone screen",
          ],
          [
            "Sam Taylor",
            "Product designer",
            "Interviewing",
            "Dribbble",
            "Design exercise",
          ],
          [
            "Lucia Gomez",
            "Head of sales",
            "Screening",
            "Referral",
            "Intro call",
          ],
          [
            "Ravi Patel",
            "Data scientist",
            "Offer",
            "Inbound",
            "Reference checks",
          ],
        ],
      },
      {
        name: "Roles",
        icon: BriefcaseJobIcon,
        columns: [
          { label: "title" },
          { label: "team", kind: "muted" },
          { label: "status", kind: "status" },
          { label: "candidates", kind: "muted" },
        ],
        rows: [
          ["Product designer", "Design", "In progress", "14"],
          ["Backend engineer", "Engineering", "Done", "22"],
          ["Head of sales", "Sales", "In progress", "9"],
          ["Data scientist", "Data", "In progress", "11"],
        ],
      },
    ],
  },
  {
    label: "For developers",
    emoji: "💻",
    color: "bg-indigo-600",
    iconColor: "text-indigo-600",
    pattern: code,
    tables: [
      {
        name: "Issues",
        icon: AlertCircleIcon,
        columns: [
          { label: "title" },
          { label: "severity", kind: "status" },
          { label: "status", kind: "status" },
          { label: "area", kind: "tags" },
        ],
        rows: [
          ["Sync stalls after laptop sleep", "Critical", "In progress", "sync"],
          ["OAuth consent shows wrong app name", "Low", "Fixed", "oauth"],
          ["Dark mode select has white menu", "Low", "To do", "ui"],
          ["Schema plan ignores renamed links", "High", "In review", "schema"],
          ["MCP query times out over 5k rows", "High", "To do", "mcp"],
          ["Favicon missing on Safari", "Low", "Fixed", "ui"],
          ["Backups skip empty workspaces", "Medium", "Blocked", "backups"],
          ["Undo restores links twice", "Medium", "Fixed", "history"],
          ["Typo on settings page", "Low", "Shipped", "ui"],
          ["Rate limit sign-in codes", "High", "In progress", "auth"],
        ],
      },
      {
        name: "Releases",
        icon: Package01Icon,
        columns: [
          { label: "version" },
          { label: "status", kind: "status" },
          { label: "changes", kind: "muted" },
          { label: "date", kind: "muted" },
        ],
        rows: [
          ["v0.9.0", "In progress", "Change history, undo", "Dec 9"],
          ["v0.8.2", "Shipped", "Sync fixes", "Dec 2"],
          ["v0.8.1", "Shipped", "OAuth for SDK apps", "Nov 26"],
          ["v0.8.0", "Shipped", "Saved views", "Nov 18"],
        ],
      },
    ],
  },
  {
    label: "For sales",
    emoji: "📈",
    color: "bg-cyan-600",
    iconColor: "text-cyan-600",
    pattern: columns,
    tables: [
      {
        name: "Deals",
        icon: CurrencySignDollarIcon,
        columns: [
          { label: "company" },
          { label: "contact", kind: "muted" },
          { label: "stage", kind: "status" },
          { label: "value", kind: "muted" },
          { label: "closeDate", kind: "muted" },
        ],
        rows: [
          ["Acme Corp", "Jane Doe", "Negotiating", "$48,000", "Dec 20"],
          ["Globex", "Hank Scorpio", "Proposal", "$22,500", "Jan 10"],
          ["Initech", "Bill Lumbergh", "Won", "$12,000", "Dec 3"],
          ["Umbrella", "Alice Abernathy", "Contacted", "$90,000", "Feb 14"],
          [
            "Stark Industries",
            "Pepper Potts",
            "Negotiating",
            "$140,000",
            "Dec 30",
          ],
          ["Wayne Enterprises", "Lucius Fox", "Lost", "$65,000", "Nov 28"],
          ["Hooli", "Gavin Belson", "Proposal", "$31,000", "Jan 22"],
          ["Pied Piper", "Richard Hendricks", "Won", "$8,500", "Nov 21"],
          ["Soylent", "Sol Roth", "Contacted", "$17,000", "Feb 3"],
          ["Vandelay", "Art Vandelay", "Follow up", "$6,200", "Dec 15"],
        ],
      },
      {
        name: "Contacts",
        icon: PhoneIcon,
        columns: [
          { label: "name" },
          { label: "company", kind: "muted" },
          { label: "title", kind: "muted" },
          { label: "lastTouch", kind: "muted" },
        ],
        rows: [
          ["Jane Doe", "Acme Corp", "VP Operations", "Today"],
          ["Pepper Potts", "Stark Industries", "CEO", "Yesterday"],
          ["Hank Scorpio", "Globex", "Founder", "Dec 4"],
          ["Lucius Fox", "Wayne Enterprises", "CTO", "Nov 28"],
          ["Art Vandelay", "Vandelay", "Importer", "Nov 26"],
        ],
      },
    ],
  },
  {
    label: "For agents",
    emoji: "🤖",
    color: "bg-red-500",
    iconColor: "text-red-500",
    pattern: network,
    tables: [
      {
        name: "Memories",
        icon: SparkleAi01Icon,
        columns: [
          { label: "fact" },
          { label: "agent", kind: "muted" },
          { label: "topics", kind: "tags" },
          { label: "learnedAt", kind: "muted" },
        ],
        rows: [
          ["Likes bullet-point summaries", "Claude", "preferences", "Today"],
          ["Wants tests before merging", "Claude", "workflow", "Today"],
          [
            "Superpaper runs on Cloudflare Workers",
            "Codex",
            "projects",
            "Yesterday",
          ],
          ["Uses pnpm, not npm", "Codex", "tools", "Dec 4"],
          ["Weekly review happens on Fridays", "Claude", "routine", "Dec 3"],
          ["Brand blue is #0090FF", "Claude", "design", "Dec 2"],
          [
            "Reviews pull requests in the morning",
            "Claude",
            "workflow",
            "Dec 1",
          ],
          ["Likes Geist for UI type", "Cursor", "design", "Nov 29"],
          ["Is vegetarian", "Claude", "personal", "Nov 20"],
          ["Avoids folders, uses tags", "Codex", "preferences", "Nov 18"],
        ],
      },
      {
        name: "Runs",
        icon: PlayCircleIcon,
        columns: [
          { label: "task" },
          { label: "agent", kind: "muted" },
          { label: "status", kind: "status" },
          { label: "changes", kind: "muted" },
        ],
        rows: [
          ["Tidy this week's notes", "Claude", "Done", "12 records"],
          ["Draft investor update", "Claude", "In progress", "1 record"],
          ["Tag unread papers", "Codex", "Done", "9 records"],
          ["Archive old tasks", "Cursor", "Failed", "0 records"],
          ["Summarise call notes", "Claude", "Done", "3 records"],
        ],
      },
    ],
  },
];
