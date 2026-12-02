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
    question: "Do you hand work to a crew, or keep it in one chat?",
    measure: "Share of sessions that send out sub-agents.",
    left: { letter: "O", name: "Orchestrator", line: "You split the work and send agents off to do the pieces." },
    right: { letter: "H", name: "Hands-on", line: "You keep the work in one conversation and steer it yourself." },
  },
  {
    id: "prompting",
    question: "Do you brief once, or talk it through?",
    measure: "How many prompts you send in a typical session.",
    left: { letter: "B", name: "Briefer", line: "A few well-packed prompts, then you let the agent run." },
    right: { letter: "T", name: "Talker", line: "Many short turns, thinking out loud with the agent." },
  },
  {
    id: "model",
    question: "Do you reach for the biggest model, or the quickest one?",
    measure: "Share of sessions on the top model tier.",
    left: { letter: "D", name: "Deep", line: "You reach for the most capable model and let it think." },
    right: { letter: "L", name: "Lean", line: "You pick the fast, light model and keep things moving." },
  },
  {
    id: "rhythm",
    question: "Do you work in bursts, or every day?",
    measure: "Share of your sessions that land on your busiest fifth of days.",
    left: { letter: "S", name: "Sprinter", line: "Big bursts on a few heavy days, then quiet." },
    right: { letter: "R", name: "Regular", line: "A steady amount most days you work." },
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
  /** Codes this type pairs well with on a team. */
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
      "Splits big work across many agents, briefs them once, picks the deepest model and goes all in on heavy days.",
    persona: "An orchestra conductor: never plays an instrument, but hears every section and brings them in on time.",
    howYouWork:
      "You write one solid brief, fan the work out to sub-agents and let the strongest model do the thinking. On your big days you run a whole crew at once.",
    strengths: [
      "Ships large changes fast",
      "Writes briefs agents can act on alone",
      "Comfortable running work in parallel",
    ],
    blindSpots: ["Burns through tokens on heavy days", "Can lose track of what each agent actually changed"],
    worksBestWith: ["HTLR", "HBDR"],
    tip: "Ask each agent to end with a short receipt of what it changed, so review stays quick.",
  },
  {
    code: "OBDR",
    name: "The Architect",
    headline: "I plan the work and let my agents build it.",
    tagline: "Designs the plan, hands pieces to agents on the deepest model, and keeps a steady pace every day.",
    persona: "An architect on site: draws the plan, walks the build every morning, never lays bricks.",
    howYouWork:
      "You think in plans and hand them out. You lean on the most capable model and show up every working day, so progress compounds.",
    strengths: ["Clear plans that survive handoff", "Steady, predictable output", "Good at reviewing agent work"],
    blindSpots: ["May over-plan small tasks", "Deep models on routine work cost more than they need to"],
    worksBestWith: ["HTLS", "HBLS"],
    tip: "Try a lighter model for the routine pieces of your plan and keep the deep one for design.",
  },
  {
    code: "OBLS",
    name: "The Quarterback",
    headline: "I call one play and a swarm of fast agents runs it.",
    tagline: "Runs many quick agents on light models in short, intense bursts.",
    persona: "A quarterback: calls one play in the huddle, and the whole team moves at once on game day.",
    howYouWork:
      "You brief once and send out a swarm on the quick models. You work in bursts: quiet for days, then everything at once.",
    strengths: ["Huge throughput per dollar", "Great at broad, parallel chores", "Moves fast under deadlines"],
    blindSpots: ["Light models can miss subtle bugs", "Bursty work can leave loose ends between sprints"],
    worksBestWith: ["HTDR", "HBDR"],
    tip: "Add one deep-model review pass at the end of a sprint to catch what the swarm missed.",
  },
  {
    code: "OBLR",
    name: "The Foreman",
    headline: "My agents and I put in a solid shift every day.",
    tagline: "Hands daily work to quick agents with tight briefs and keeps a steady rhythm.",
    persona: "A site foreman: assigns the day's jobs at 8 AM, checks them by 5, every day.",
    howYouWork:
      "You keep a crew of light, fast agents busy on well-scoped jobs, and you do it most days rather than in bursts.",
    strengths: ["Reliable daily output", "Cheap to run at scale", "Briefs that leave little room for drift"],
    blindSpots: ["Hard problems can get the same quick treatment as easy ones"],
    worksBestWith: ["HTDS", "HBDS"],
    tip: "Flag the one hard task each week and give it the deep model and a longer conversation.",
  },
  {
    code: "OTDS",
    name: "The Showrunner",
    headline: "I run a writers' room of AI agents on my big days.",
    tagline: "Talks the work through, delegates to agents on the deepest model, and goes big in bursts.",
    persona: "A TV showrunner: in the room talking ideas through, then sending writers off to draft each episode.",
    howYouWork:
      "You think out loud with the agent, then fan the pieces out to sub-agents on the strongest model. Your heavy days are very heavy.",
    strengths: [
      "Explores ideas before committing",
      "Combines discussion with parallel execution",
      "High ceiling on big days",
    ],
    blindSpots: ["Long chats plus many agents add up fast", "Can keep talking after the plan is clear"],
    worksBestWith: ["HBLR", "OBLR"],
    tip: "Once the plan is clear, write it as one brief and hand it off rather than continuing the chat.",
  },
  {
    code: "OTDR",
    name: "The Editor",
    headline: "I talk with my AI agents all day and ship every day.",
    tagline: "Delegates to deep-model agents while staying in conversation, at a steady daily pace.",
    persona:
      "An editor-in-chief: talks with every writer, sends drafts back with notes, and ships an edition every day.",
    howYouWork:
      "You stay in the conversation and give lots of notes while agents do the parallel work. You show up daily and keep the quality bar high.",
    strengths: ["High quality through close editing", "Consistent daily progress", "Good feedback loops with agents"],
    blindSpots: ["Lots of turns per session can slow the agents down"],
    worksBestWith: ["HBLS", "OBLS"],
    tip: "Batch three small corrections into one prompt instead of sending them one at a time.",
  },
  {
    code: "OTLS",
    name: "The Host",
    headline: "I keep the conversation going while fast AI agents come and go.",
    tagline: "Chats a lot, runs many quick agents, and works in big bursts.",
    persona: "A talk-show host: chatting the whole time while the guests rotate through.",
    howYouWork:
      "You talk with the agent constantly and keep several quick agents running, mostly on intense days with quiet ones in between.",
    strengths: [
      "Energetic, fast iteration",
      "Cheap models keep experiments affordable",
      "Good at juggling many threads",
    ],
    blindSpots: ["Easy to lose the thread across agents", "Quick models plus quick chat can skip careful thinking"],
    worksBestWith: ["HBDR", "OBDR"],
    tip: "Keep a running list of what each agent is doing so nothing gets dropped between guests.",
  },
  {
    code: "OTLR",
    name: "The Dispatcher",
    headline: "I keep my AI projects moving, every single day.",
    tagline: "Talks things through, hands out work to quick agents, and keeps a steady daily rhythm.",
    persona: "A dispatcher: on calls all day, handing out jobs and keeping every crew moving.",
    howYouWork:
      "You keep up a steady conversation and hand out small jobs to fast agents. You are there most days and keep momentum going.",
    strengths: ["Steady momentum", "Low cost per task", "Good at unblocking and follow-through"],
    blindSpots: ["Deep problems may need more than quick agents and short turns"],
    worksBestWith: ["HBDS", "OBDS"],
    tip: "Set aside one session a week on the deep model for the problem you keep circling.",
  },
  {
    code: "HBDS",
    name: "The Specialist",
    headline: "I go deep with one AI and a clear brief.",
    tagline: "Works one-on-one with the deepest model, gives tight briefs, and goes hard on heavy days.",
    persona: "A surgeon: one patient, one clear plan, total focus during the long operation.",
    howYouWork:
      "You keep the work in a single conversation, write a precise brief and pick the strongest model. You save it up for big focused days.",
    strengths: [
      "Deep, careful results",
      "Clear briefs mean little back and forth",
      "Great on hard, single-threaded problems",
    ],
    blindSpots: ["Parallel chores take longer than they need to", "Heavy days can be very expensive"],
    worksBestWith: ["OTLR", "OBLR"],
    tip: "Hand the side chores to a sub-agent so your main session stays on the hard part.",
  },
  {
    code: "HBDR",
    name: "The Craftsman",
    headline: "I work with one AI, carefully, every day.",
    tagline: "One conversation, a clear brief, the deepest model, and a steady daily habit.",
    persona: "A master woodworker: one bench, the best tools, a little progress every day.",
    howYouWork:
      "You keep things in one conversation, brief it well and let the most capable model think. You use AI most working days at a calm pace.",
    strengths: ["Consistently high quality", "Low chaos, easy to review", "Sustainable habit"],
    blindSpots: ["Can be slower on work that splits up easily"],
    worksBestWith: ["OBLS", "OTLS"],
    tip: "Next time a task has three independent parts, try sending them to three agents at once.",
  },
  {
    code: "HBLS",
    name: "The Hacker",
    headline: "Give me a fast AI and a clear goal and I'll ship it tonight.",
    tagline: "One conversation, a tight brief, quick models, and intense bursts.",
    persona: "A hackathon coder: one laptop, one idea, ship by morning.",
    howYouWork:
      "You brief a fast model once and let it rip in a single conversation. You do your best work in late, focused bursts.",
    strengths: ["Very fast to a working result", "Cheap and focused", "Great for prototypes"],
    blindSpots: ["Quick models can leave subtle bugs behind", "Bursts can leave cleanup for later"],
    worksBestWith: ["OBDR", "OTDR"],
    tip: "Before you call it done, ask a deeper model to review the diff once.",
  },
  {
    code: "HBLR",
    name: "The Tinkerer",
    headline: "I fix a little something with AI every day.",
    tagline: "One conversation, a clear ask, a quick model, most days of the week.",
    persona: "A home tinkerer: a small fix on the workbench every evening.",
    howYouWork:
      "You use a fast model in one conversation for well-defined tasks, a few every day. It is a habit more than an event.",
    strengths: ["Low cost, steady value", "Clear, scoped asks", "Builds a strong daily habit"],
    blindSpots: ["Bigger problems may never get a proper deep session"],
    worksBestWith: ["OTDS", "OBDS"],
    tip: "Once a week, pick a bigger problem and give it the deep model and a full brief.",
  },
  {
    code: "HTDS",
    name: "The Scholar",
    headline: "I dig into big questions with the deepest AI I can find.",
    tagline: "Long conversations with the deepest model, in big focused bursts.",
    persona: "A scholar: long, deep sessions in the library, chasing one question to the bottom.",
    howYouWork:
      "You talk things through at length with the most capable model, testing ideas back and forth. You do it in bursts when a big question is on the table.",
    strengths: ["Thinks problems through properly", "Catches flaws before building", "Great for design and research"],
    blindSpots: ["Long deep chats are the costliest way to use AI", "Can keep digging after the answer is clear"],
    worksBestWith: ["OBLR", "OTLR"],
    tip: "When the question settles, ask the model to write the answer down as a brief and stop there.",
  },
  {
    code: "HTDR",
    name: "The Pair Programmer",
    headline: "I pair with AI every day, thinking out loud.",
    tagline: "A daily, conversational partnership with the deepest model in one session.",
    persona: "A pair programmer: two people, one keyboard, talking through every line, every day.",
    howYouWork:
      "You keep one conversation going with the strongest model and talk through the work as you go. You do it most working days.",
    strengths: [
      "Close collaboration, fewer surprises",
      "Learns fast from the back and forth",
      "Steady, high-quality work",
    ],
    blindSpots: ["Chatty sessions on a deep model add up", "Parallel work waits its turn"],
    worksBestWith: ["OBLS", "OTLS"],
    tip: "When a side task comes up mid-chat, send it to a sub-agent instead of switching topics.",
  },
  {
    code: "HTLS",
    name: "The Brainstormer",
    headline: "I bounce ideas off a fast AI when inspiration hits.",
    tagline: "Quick back-and-forth with a light model, in bursts of ideas.",
    persona: "A writers' room whiteboard: fast, messy, full of ideas, busiest right before a deadline.",
    howYouWork: "You chat fast with a quick model, throwing ideas around. You come in bursts when something sparks.",
    strengths: ["Lots of ideas, cheaply", "Fast feedback", "Low barrier to start"],
    blindSpots: ["Ideas can stay ideas", "Quick models may agree too easily"],
    worksBestWith: ["OBDR", "HBDR"],
    tip: "End each burst by asking for the top idea as a one-paragraph brief you can act on.",
  },
  {
    code: "HTLR",
    name: "The Explorer",
    headline: "I explore with AI every day, one question at a time.",
    tagline: "Daily, curious conversations with a quick model in a single session.",
    persona: "A field explorer: out every day, notebook in hand, asking what's over the next hill.",
    howYouWork: "You chat with a fast model most days, following your curiosity one question at a time.",
    strengths: ["Learns quickly", "Cheap, steady habit", "Comfortable with open-ended questions"],
    blindSpots: ["Harder problems may need a deeper model and a clearer brief"],
    worksBestWith: ["OBDS", "OTDS"],
    tip: "When a question turns into a project, write it up as a brief and give it to the deep model.",
  },
] as const;

const BY_CODE = new Map<string, AiType>(AI_TYPES.map((t) => [t.code, t]));

export function getAiType(code: string): AiType | undefined {
  return BY_CODE.get(code.toUpperCase());
}

export const AI_TYPE_CODES: readonly AiTypeCode[] = AI_TYPES.map((t) => t.code);
