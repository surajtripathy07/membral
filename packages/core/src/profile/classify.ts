// Reads a person's AI type from their ProfileStats: one letter per axis
// (types-catalog.ts), each axis split at a threshold.
//
// The thresholds are hand-set, provisional values, picked so each letter
// should split people roughly in half. They are meant to be replaced by the
// medians of real users once there is a population to measure; nothing
// recalibrates them yet. Each profile.json records the thresholds it was read
// with, so a later change does not silently re-read an old file.

import { percent } from "./format.js";
import type { AxisInputs, ProfileStats } from "./stats.js";
import { AI_AXES, type AiType, type AxisId, getAiType } from "./types-catalog.js";

/** Share of top-level sessions that send out sub-agents; at or above → O (Orchestrator). */
export const DELEGATION_THRESHOLD = 0.3;
/** Median prompts per top-level session; at or below → B (Briefer). */
export const PROMPTING_THRESHOLD = 6;
/** Share of top-level sessions on a top-tier model from any provider (top-models.ts); at or above → D (Deep). */
export const MODEL_THRESHOLD = 0.4;
/** Share of sessions on the busiest fifth of active days; at or above → S (Sprinter). */
export const RHYTHM_THRESHOLD = 0.45;

export interface AxisThresholds {
  delegation: number;
  prompting: number;
  model: number;
  rhythm: number;
}

export const DEFAULT_AXIS_THRESHOLDS: Readonly<AxisThresholds> = {
  delegation: DELEGATION_THRESHOLD,
  prompting: PROMPTING_THRESHOLD,
  model: MODEL_THRESHOLD,
  rhythm: RHYTHM_THRESHOLD,
};

/** Fewer top-level sessions than this and no type is read. */
export const MIN_TOP_LEVEL_SESSIONS = 10;

/**
 * Fewer days with a session than this and the rhythm letter is R by default: on so few days one
 * busy week can look like a habit of bursts.
 */
export const MIN_ACTIVE_DAYS_FOR_RHYTHM = 10;

/**
 * How near the split point a reading counts as close to the line: 5 points on a share, 1 prompt on
 * the median. A median of 6 or below is B, so on prompting "close" means it could cross either way
 * within 1 prompt: above 5 and at most 7.
 */
export const CLOSE_TO_LINE: Readonly<AxisThresholds> = {
  delegation: 0.05,
  prompting: 1,
  model: 0.05,
  rhythm: 0.05,
};

export interface AxisReading {
  id: AxisId;
  /** The measured value: a 0..1 share, or the median prompt count for `prompting`. */
  value: number;
  threshold: number;
  side: "left" | "right";
  letter: string;
  /** Where the marker sits on the track: 0 = far left, 1 = far right, the threshold in the middle. */
  position: number;
  /**
   * Rhythm only: too few active days to read, so the letter is R by default. `value` still holds the
   * measured burst share, which may sit on the S side of the threshold.
   */
  held?: { activeDays: number; needed: number };
  /** The value sits within CLOSE_TO_LINE of the threshold, so a few more sessions could flip the letter. */
  close?: boolean;
}

export type Classification =
  | { status: "classified"; code: string; type: AiType; axes: AxisReading[] }
  | { status: "not-enough-data"; topLevelSessions: number; needed: number };

/** Keeps a marker visibly on its own side of the middle line. */
const SIDE_GAP = 0.04;

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** Track position for a 0..1 share where `>= threshold` is the left side. */
export function sharePosition(value: number, threshold: number): number {
  const v = clamp01(value);
  if (v >= threshold) {
    const depth = threshold >= 1 ? 1 : (v - threshold) / (1 - threshold);
    return Math.min(0.5 - SIDE_GAP, 0.5 - 0.5 * depth);
  }
  const depth = threshold <= 0 ? 1 : (threshold - v) / threshold;
  return Math.max(0.5 + SIDE_GAP, 0.5 + 0.5 * depth);
}

/** Track position for a prompt count where `<= threshold` is the left side; log scale, 1 prompt at the far left, 4x the threshold at the far right. */
export function promptPosition(value: number, threshold: number): number {
  const v = Math.max(1, value);
  const t = Math.max(1.01, threshold);
  if (v <= t) return Math.min(0.5 - SIDE_GAP, 0.5 * (Math.log(v) / Math.log(t)));
  return Math.max(0.5 + SIDE_GAP, 0.5 + 0.5 * clamp01(Math.log(v / t) / Math.log(4)));
}

function axisValue(id: AxisId, axes: AxisInputs): number {
  switch (id) {
    case "delegation":
      return axes.delegationShare;
    case "prompting":
      return axes.medianPrompts;
    case "model":
      return axes.topTierShare;
    case "rhythm":
      return axes.burstShare;
  }
}

/**
 * One axis's letter and track position. Pass `activeDays` (stats.totals.activeDays) to apply the
 * rhythm letter's day minimum; classifyProfile does. Without it the rhythm letter is read as measured.
 */
export function readAxis(
  id: AxisId,
  axes: AxisInputs,
  thresholds: AxisThresholds = DEFAULT_AXIS_THRESHOLDS,
  activeDays?: number,
): AxisReading {
  const axis = AI_AXES.find((a) => a.id === id)!;
  const value = axisValue(id, axes);
  const threshold = thresholds[id];
  if (id === "rhythm" && activeDays !== undefined && activeDays < MIN_ACTIVE_DAYS_FOR_RHYTHM) {
    return {
      id,
      value,
      threshold,
      side: "right",
      letter: axis.right.letter,
      position: 0.5 + SIDE_GAP,
      held: { activeDays, needed: MIN_ACTIVE_DAYS_FOR_RHYTHM },
    };
  }
  const left = id === "prompting" ? value <= threshold : value >= threshold;
  const reading: AxisReading = {
    id,
    value,
    threshold,
    side: left ? "left" : "right",
    letter: left ? axis.left.letter : axis.right.letter,
    position: id === "prompting" ? promptPosition(value, threshold) : sharePosition(value, threshold),
  };
  const margin = CLOSE_TO_LINE[id];
  const close =
    id === "prompting"
      ? value > threshold - margin && value <= threshold + margin
      : Math.abs(value - threshold) <= margin + 1e-9;
  if (close) reading.close = true;
  return reading;
}

export function classifyProfile(
  stats: Pick<ProfileStats, "axes" | "totals">,
  thresholds: AxisThresholds = DEFAULT_AXIS_THRESHOLDS,
): Classification {
  const sessions = stats.totals.topLevelSessions;
  if (sessions < MIN_TOP_LEVEL_SESSIONS) {
    return { status: "not-enough-data", topLevelSessions: sessions, needed: MIN_TOP_LEVEL_SESSIONS };
  }
  const axes = AI_AXES.map((a) => readAxis(a.id, stats.axes, thresholds, stats.totals.activeDays));
  const code = axes.map((a) => a.letter).join("");
  return { status: "classified", code, type: getAiType(code)!, axes };
}

/** One first-person line under an axis track, e.g. "62% of my sessions send out sub-agents." */
export function axisLine(reading: AxisReading): string {
  if (reading.held) {
    const { activeDays, needed } = reading.held;
    return `This page counts sessions on ${activeDays} day${activeDays === 1 ? "" : "s"}, fewer than the ${needed} needed to tell bursts from an even pace, so this letter is R by default for now.`;
  }
  const line = measuredLine(reading);
  return reading.close ? `${line} That is close to the line, so this letter could flip.` : line;
}

function measuredLine(reading: AxisReading): string {
  switch (reading.id) {
    case "delegation":
      return `${percent(reading.value)} of my sessions send out sub-agents.`;
    case "prompting": {
      const n = Math.round(reading.value * 10) / 10;
      const prompts = `${n} prompt${n === 1 ? "" : "s"} in a typical session`;
      return reading.side === "left" ? `${prompts}, then the agent runs.` : `${prompts}; I talk the work through.`;
    }
    case "model":
      return `${percent(reading.value)} of the sessions I start run on a top-tier model, such as Fable, Opus, GPT-5 or Gemini Pro.`;
    case "rhythm":
      return `${percent(reading.value)} of my sessions fall on my busiest fifth of days.`;
  }
}
