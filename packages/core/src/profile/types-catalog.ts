// The AI type catalogue: four axes, sixteen types, one persona each.
//
// Shared by the `membral profile` command (which classifies a person) and the
// public /types pages on membral.me (which describe each type). Copy only —
// no thresholds live here; see classify.ts for how a person lands on a side.
//
// Each axis splits at a hand-set, provisional threshold (classify.ts), picked
// so every letter is roughly a 50/50 and the sixteen types spread out instead
// of piling into one. The thresholds are meant to be replaced by the medians
// of real users once there is a population to measure.

export type AxisId = "delegation" | "prompting" | "model" | "rhythm";

export interface AxisSide {
  letter: string;
  name: string;
  /** One line, second person: what being on this side looks like. */
  line: string;
}

export interface AiAxis {
  id: AxisId;
  /** Short question the axis answers. */
  question: string;
  /** What is measured, in plain words. */
  measure: string;
  left: AxisSide;
  right: AxisSide;
}

export const AI_AXES: readonly AiAxis[] = [
  {
    id: "delegation",
    question: "Do your sessions send out sub-agents, or do the work themselves?",
    measure: "Share of sessions that send out sub-agents.",
    left: {
      letter: "O",
      name: "Orchestrator",
      line: "A good share of your sessions send sub-agents off to do the pieces.",
    },
    right: { letter: "H", name: "Hands-on", line: "Most of your sessions do the work without sub-agents." },
  },
  {
    id: "prompting",
    question: "Do you send a few prompts, or talk it through?",
    measure: "How many prompts you send in a typical session.",
    left: { letter: "B", name: "Briefer", line: "Few prompts per session, then the agent runs." },
    right: { letter: "T", name: "Talker", line: "Many prompts per session, steering as you go." },
  },
  {
    id: "model",
    question: "Do your sessions run on a top-tier model, or on others?",
    measure: "Share of sessions on a top-tier model from any provider, such as Fable, Opus, GPT-5 or Gemini Pro.",
    left: { letter: "D", name: "Deep", line: "A large share of your sessions run on a top-tier model." },
    right: { letter: "L", name: "Lean", line: "Most of your sessions run on models outside the top tier." },
  },
  {
    id: "rhythm",
    question: "Do you work in bursts, or at an even pace?",
    measure: "Share of your sessions that land on your busiest fifth of days.",
    left: { letter: "S", name: "Sprinter", line: "A few heavy days carry a large share of your sessions." },
    right: { letter: "R", name: "Regular", line: "No small set of days carries a large share of your sessions." },
  },
] as const;

export type AiTypeCode =
  | "OBDS"
  | "OBDR"
  | "OBLS"
  | "OBLR"
  | "OTDS"
  | "OTDR"
  | "OTLS"
  | "OTLR"
  | "HBDS"
  | "HBDR"
  | "HBLS"
  | "HBLR"
  | "HTDS"
  | "HTDR"
  | "HTLS"
  | "HTLR";

export interface AiType {
  code: AiTypeCode;
  /** "The Conductor" */
  name: string;
  /** One sentence, first person, for the profile page hero: "I build with a crew of AI agents." */
  headline: string;
  /** One sentence, third person, for SEO and cards. */
  tagline: string;
  /** The persona the type is equated to, in a sentence. */
  persona: string;
  /** Two or three sentences on how this type works with AI, second person. */
  howYouWork: string;
  strengths: readonly string[];
  blindSpots: readonly string[];
  /**
   * The two types that balance this one: its opposite on all four letters, and its opposite on crew and model
   * (O/H and D/L flipped, same prompting and rhythm). Symmetric by construction; the catalogue test checks it.
   */
  worksBestWith: readonly AiTypeCode[];
  /** One concrete tip to get more out of AI, second person. */
  tip: string;
}

export const AI_TYPES: readonly AiType[] = [
  {
    code: "OBDS",
    name: "The Conductor",
    headline: "I build with a crew of AI agents.",
    tagline:
      "Starts on a top-tier model, keeps prompts few, sends sub-agents off on big work and goes all in on heavy days.",
    persona: "An orchestra conductor: hears every section and brings each one in on time.",
    howYouWork:
      "You give a short brief, and your sessions, mostly on a top-tier model, fan the work out to sub-agents. Your heavy days carry a large share of it.",
    strengths: [
      "Suited to large work that splits into pieces",
      "Few prompts per session",
      "Suited to work that runs in parallel",
    ],
    blindSpots: ["Heavy days can use a lot of tokens", "Can lose track of what each agent actually changed"],
    worksBestWith: ["HTLR", "HBLS"],
    tip: "Ask each agent to end with a short receipt of what it changed, so review stays quick.",
  },
  {
    code: "OBDR",
    name: "The Architect",
    headline: "I plan the work and let my agents build it.",
    tagline: "Starts on a top-tier model, gives a short brief and hands pieces to sub-agents, at a steady pace.",
    persona: "An architect: draws the plan and hands the build to the crew.",
    howYouWork:
      "You brief in a few prompts on a top-tier model and hand the pieces out to sub-agents, spread across the days you use AI.",
    strengths: [
      "Short briefs, then handoff",
      "Steady, predictable pace",
      "Suited to work that can be planned up front",
    ],
    blindSpots: ["May over-plan small tasks", "A top-tier model may be more than routine work needs"],
    worksBestWith: ["HTLS", "HBLR"],
    tip: "Try a faster model for the routine pieces of your plan and keep the top tier for design.",
  },
  {
    code: "OBLS",
    name: "The Quarterback",
    headline: "I call the play and a crew of agents runs it.",
    tagline: "Starts on faster models and sends sub-agents off after a short brief, in bursts.",
    persona: "A quarterback: calls the play in the huddle, and the whole team moves at once on game day.",
    howYouWork:
      "You send a few prompts, and your sessions, mostly on faster models, send a crew of agents to take it from there. A large share of your sessions land on a few heavy days.",
    strengths: ["Suited to covering a lot of ground", "Suited to broad, parallel chores", "Suited to deadline pushes"],
    blindSpots: [
      "Faster models can miss what a top-tier review would catch",
      "Bursty work can leave loose ends between heavy days",
    ],
    worksBestWith: ["HTDR", "HBDS"],
    tip: "Add one top-tier review pass at the end of a heavy day to catch what the crew missed.",
  },
  {
    code: "OBLR",
    name: "The Foreman",
    headline: "My agents and I put in a steady shift.",
    tagline: "Starts on faster models and hands work to sub-agents, at an even pace.",
    persona: "A site foreman: writes up the job sheet and keeps the crew busy.",
    howYouWork: "You keep a crew of agents busy on jobs of a few prompts each, with no few days carrying the load.",
    strengths: ["Steady pace", "Keeps many small jobs moving", "Short briefs"],
    blindSpots: ["Hard problems can get the same quick treatment as easy ones"],
    worksBestWith: ["HTDS", "HBDR"],
    tip: "Flag the one hard task each week and give it a top-tier model and a longer conversation.",
  },
  {
    code: "OTDS",
    name: "The Showrunner",
    headline: "I run a writers' room of AI agents on my big days.",
    tagline: "Talks the work through on a top-tier model, sends sub-agents off, and goes big in bursts.",
    persona: "A TV showrunner: in the room talking ideas through, then sending writers off to draft each episode.",
    howYouWork:
      "You think out loud with the agent on a top-tier model, then fan the pieces out to sub-agents. A few heavy days carry a large share of it.",
    strengths: [
      "Talks ideas through before handing off",
      "Combines discussion with parallel work",
      "Does a lot on heavy days",
    ],
    blindSpots: [
      "Many prompts plus many agents can use a lot of tokens",
      "Long sessions can run past the point of a decision",
    ],
    worksBestWith: ["HBLR", "HTLS"],
    tip: "Once the plan is clear, write it as one brief and hand it off rather than continuing the chat.",
  },
  {
    code: "OTDR",
    name: "The Editor",
    headline: "I stay in the conversation while my agents do the work.",
    tagline: "Starts on a top-tier model and sends sub-agents off while staying in the conversation, at a steady pace.",
    persona: "An editor-in-chief: talks with every writer and sends drafts back with notes.",
    howYouWork:
      "You stay in the conversation on a top-tier model and give lots of notes while sub-agents do the pieces, at much the same pace from day to day.",
    strengths: ["Close steering of agent work", "Steady pace", "Lots of feedback to the agents"],
    blindSpots: ["Lots of turns per session can slow the agents down"],
    worksBestWith: ["HBLS", "HTLR"],
    tip: "Batch three small corrections into one prompt instead of sending them one at a time.",
  },
  {
    code: "OTLS",
    name: "The Host",
    headline: "I keep the conversation going while AI agents come and go.",
    tagline: "Talks a lot on faster models, sends sub-agents off, and works in big bursts.",
    persona: "A talk-show host: keeps the conversation going while the guests rotate through.",
    howYouWork:
      "You talk with the agent constantly, mostly on faster models, and keep several sub-agents running, often on a few heavy days.",
    strengths: ["Lots of back and forth", "Suited to quick experiments", "Juggles many threads"],
    blindSpots: ["Easy to lose the thread across agents", "Fast turns leave little room to stop and check"],
    worksBestWith: ["HBDR", "HTDS"],
    tip: "Keep a running list of what each agent is doing so nothing gets dropped between guests.",
  },
  {
    code: "OTLR",
    name: "The Dispatcher",
    headline: "I keep my agents moving at a steady pace.",
    tagline: "Talks things through on faster models and hands work to sub-agents, at an even pace.",
    persona: "A dispatcher: on the radio, handing out jobs and keeping every crew moving.",
    howYouWork:
      "You keep up a steady conversation, mostly on faster models, and hand out small jobs to sub-agents, spread across the days you use AI.",
    strengths: ["Steady momentum", "Suited to small jobs", "Keeps several jobs moving"],
    blindSpots: ["Deep problems may need a top-tier model and longer turns"],
    worksBestWith: ["HBDS", "HTDR"],
    tip: "Set aside one session a week on a top-tier model for the problem you keep circling.",
  },
  {
    code: "HBDS",
    name: "The Specialist",
    headline: "I go deep with one AI and a short brief.",
    tagline: "Works on a top-tier model without sub-agents, from a few prompts, and goes hard on heavy days.",
    persona: "A specialist on call: one case, one clear plan, full attention.",
    howYouWork:
      "Your sessions do the work themselves, from a few prompts on a top-tier model. A large share of them land on a few heavy days.",
    strengths: ["Suited to hard, single-thread problems", "Little back and forth"],
    blindSpots: [
      "Rarely uses sub-agents for work that splits up",
      "Heavy days on a top-tier model can use a lot of tokens",
    ],
    worksBestWith: ["OTLR", "OBLS"],
    tip: "Hand the side chores to a sub-agent so your main session stays on the hard part.",
  },
  {
    code: "HBDR",
    name: "The Artisan",
    headline: "I work with one AI at a steady pace.",
    tagline: "No sub-agents, a few prompts, a top-tier model, at an even pace.",
    persona: "An artisan at the bench: one piece at a time, good tools, steady progress.",
    howYouWork:
      "Your sessions do the work themselves from a few prompts and let a top-tier model think, at much the same pace from day to day.",
    strengths: ["Unhurried, single-thread work", "One thread to follow", "Steady habit"],
    blindSpots: ["Rarely uses sub-agents for work that splits up"],
    worksBestWith: ["OTLS", "OBLR"],
    tip: "Next time a task has three independent parts, try sending them to three agents at once.",
  },
  {
    code: "HBLS",
    name: "The Hacker",
    headline: "Give me a fast AI and a short brief and I am off.",
    tagline: "No sub-agents, a few prompts, faster models, and intense bursts.",
    persona: "A hackathon coder: one laptop, one idea, everything on a few big days.",
    howYouWork:
      "You give a fast model a few prompts and let it run, without sub-agents. A large share of your sessions land on a few heavy days.",
    strengths: ["Few prompts per session", "One thread at a time", "Suited to prototypes"],
    blindSpots: ["Faster models can miss what a top-tier review would catch", "Bursts can leave cleanup for later"],
    worksBestWith: ["OTDR", "OBDS"],
    tip: "Before you call it done, ask a top-tier model to review the diff once.",
  },
  {
    code: "HBLR",
    name: "The Mechanic",
    headline: "I give AI one job at a time, at a steady pace.",
    tagline: "No sub-agents, a few prompts, a faster model, at a steady pace.",
    persona: "A mechanic in the shop: one job at a time, steadily through the list.",
    howYouWork: "You give a fast model one job at a time, without sub-agents, with no few days carrying the load.",
    strengths: ["Steady habit", "Short asks", "Suited to small jobs"],
    blindSpots: ["Bigger problems may want a top-tier model and a longer session"],
    worksBestWith: ["OTDS", "OBDR"],
    tip: "Once a week, pick a bigger problem and give it a top-tier model and a full brief.",
  },
  {
    code: "HTDS",
    name: "The Scholar",
    headline: "I dig into big questions with a top-tier model.",
    tagline: "Many-prompt conversations on a top-tier model, in big bursts.",
    persona: "A scholar: long, deep sessions in the library, chasing one question to the bottom.",
    howYouWork:
      "You talk things through with a top-tier model, testing ideas back and forth. A large share of it lands on a few heavy days.",
    strengths: ["Talks problems through", "Explores before building", "Suited to design and research"],
    blindSpots: [
      "Many prompts on a top-tier model can use a lot of tokens",
      "Long sessions can run past the point of a decision",
    ],
    worksBestWith: ["OBLR", "OTLS"],
    tip: "When the question settles, ask the model to write the answer down as a brief and stop there.",
  },
  {
    code: "HTDR",
    name: "The Pair Programmer",
    headline: "I pair with AI, thinking out loud.",
    tagline: "A conversational partnership with a top-tier model, at a steady pace.",
    persona: "A pair programmer: two people, one keyboard, talking through every line.",
    howYouWork:
      "You keep the conversation going with a top-tier model and talk through the work as you go, spread across the days you use AI.",
    strengths: ["Close collaboration", "Lots of back and forth", "Steady pace"],
    blindSpots: [
      "Many prompts on a top-tier model can use a lot of tokens",
      "Rarely uses sub-agents for work that splits up",
    ],
    worksBestWith: ["OBLS", "OTLR"],
    tip: "When a side task comes up mid-chat, send it to a sub-agent instead of switching topics.",
  },
  {
    code: "HTLS",
    name: "The Brainstormer",
    headline: "I bounce ideas off a fast AI when inspiration hits.",
    tagline: "Back and forth with a faster model, in bursts of ideas.",
    persona: "A brainstormer at the whiteboard: quick lines, many drafts, many of them on a few busy days.",
    howYouWork: "You go back and forth with a faster model, throwing ideas around, often on a few heavy days.",
    strengths: ["Lots of back and forth on ideas", "Suited to quick experiments", "Easy to start"],
    blindSpots: ["Sessions may end before the idea becomes a plan"],
    worksBestWith: ["OBDR", "OTDS"],
    tip: "End each burst by asking for the top idea as a one-paragraph brief you can act on.",
  },
  {
    code: "HTLR",
    name: "The Explorer",
    headline: "I explore with AI, one question at a time.",
    tagline: "Curious conversations with a faster model, at an even pace.",
    persona: "A field explorer: notebook in hand, asking what's over the next hill.",
    howYouWork:
      "You chat with a fast model, following your curiosity one question at a time, at much the same pace from day to day.",
    strengths: ["Asks a lot of questions", "Steady habit", "Comfortable with open-ended questions"],
    blindSpots: ["Harder problems may want a top-tier model"],
    worksBestWith: ["OBDS", "OTDR"],
    tip: "When a question turns into a project, write it up as a brief and give it to a top-tier model.",
  },
] as const;

const BY_CODE = new Map<string, AiType>(AI_TYPES.map((t) => [t.code, t]));

export function getAiType(code: string): AiType | undefined {
  return BY_CODE.get(code.toUpperCase());
}

export const AI_TYPE_CODES: readonly AiTypeCode[] = AI_TYPES.map((t) => t.code);
