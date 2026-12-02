// /types and /types/[code] page copy. The type copy itself (axes, names, personas, tips) is not here: it lives in
// @membral/core (packages/core/src/profile/types-catalog.ts), shared with the `membral profile` command, so the page
// and the profile say the same thing. This file holds only the page-level words around it: headings, the intro, the
// call to action, and the small helpers that turn a code into a URL and its letters into axis sides.
//
// Visible copy rules, as on /compare: no em dash, no exclamation mark (types.test.tsx checks both).

import {
  AI_AXES,
  AI_TYPES,
  type AiAxis,
  type AiType,
  type AxisSide,
  getAiType,
  MIN_ACTIVE_DAYS_FOR_RHYTHM,
  topTierFamilyNames,
} from "@membral/core";

export const PROFILE_COMMAND = "npx membral@latest profile";

export const TYPES_PAGE = {
  kicker: "AI types",
  heading: "What's your AI type?",
  lede: "Sixteen ways people work with coding agents, read from four habits in your own sessions.",
  title: "What's your AI type? The 16 AI types | Membral",
  description:
    "Sixteen AI types from four habits: sub-agents or none, a few prompts or many, top-tier models or others, bursts or an even pace. Find yours with one command that runs on your machine.",
  howHeading: "How it works",
  how: "Your type is four letters, one from each axis below. Each axis splits at a fixed point set by hand, so treat your type as a mirror of your habits, not a grade. When a reading sits close to a split point, your profile says so, since that letter could flip as sessions are added. Membral reads counts only, such as how many prompts a session has or which model it used, and never what you wrote.",
  modelNote: `Top tier means ${topTierFamilyNames()}, through any provider. Their smaller versions (mini, nano, flash, lite and Grok fast), older versions such as GPT-4 and o3, and models from other labs count as others.`,
  rhythmNote: `The rhythm letter needs sessions on at least ${MIN_ACTIVE_DAYS_FOR_RHYTHM} days. With fewer, it is R by default, since on so few days one busy week can look like a habit of bursts.`,
  axesHeading: "The four axes",
  axesFig: "four axes, two sides each",
  measureLabel: "Measure",
  gridHeading: "The sixteen types",
  gridFig: "sixteen types",
  gridCaption: "Types are listed in groups of four that share their first two letters.",
};

export const FIND_TYPE = {
  heading: "Find your type",
  label: "Run",
  copyLabel: "Copy the profile command",
  note: "It runs on your machine and needs no account. Nothing leaves your computer.",
  copied: "Profile command copied.",
  starLead: "Membral is open source.",
  starLink: "Star it on GitHub",
  starAfter: "to help more people find it.",
};

export const TYPE_PAGE = {
  kicker: "AI type",
  lettersHeading: "The four letters",
  lettersFig: "what each letter means",
  otherSide: "The other side:",
  howHeading: "How you work",
  personaLabel: "Persona",
  strengthsHeading: "Strengths",
  blindSpotsHeading: "Blind spots",
  tipHeading: "One tip",
  pairsHeading: "Balanced by",
  pairsNote: "The type opposite you on all four letters, and the one opposite you on sub-agents and model.",
  pagerLabel: "More AI types",
  prev: "Previous",
  next: "Next",
  all: "See all 16 types",
  inviteLead: "What's your type?",
  inviteBody: "Find out with one command, on your machine:",
  inviteLink: "How it works",
};

/** The URL path of a type page. Codes are uppercase in the catalogue and lowercase in the URL. */
export function typePath(code: string): string {
  return `/types/${code.toLowerCase()}`;
}

/** Resolves a URL segment to a type, only when the segment is the lowercase code. */
export function typeFromSlug(slug: string): AiType | undefined {
  return slug === slug.toLowerCase() ? getAiType(slug) : undefined;
}

/** The type before and after this one in catalogue order, wrapping round at the ends. */
export function neighbours(code: string): { prev: AiType; next: AiType } {
  const i = AI_TYPES.findIndex((t) => t.code === code);
  const n = AI_TYPES.length;
  return { prev: AI_TYPES[(i - 1 + n) % n], next: AI_TYPES[(i + 1) % n] };
}

export interface TypeLetter {
  axis: AiAxis;
  side: AxisSide;
  other: AxisSide;
  /** The type that differs from this one in this letter only. */
  flip: AiType;
}

/** Spells a code out: for each axis, the side its letter stands for and the type one letter away. */
export function lettersOf(code: string): TypeLetter[] {
  return AI_AXES.map((axis, i) => {
    const onLeft = code[i] === axis.left.letter;
    const side = onLeft ? axis.left : axis.right;
    const other = onLeft ? axis.right : axis.left;
    const flipCode = code.slice(0, i) + other.letter + code.slice(i + 1);
    const flip = getAiType(flipCode);
    if (!flip) throw new Error(`no type ${flipCode}`);
    return { axis, side, other, flip };
  });
}

export function typeTitle(t: AiType): string {
  return `${t.code} · ${t.name} · AI type | Membral`;
}

export function typeDescription(t: AiType): string {
  return `${t.name} (${t.code}). ${t.tagline}`;
}
