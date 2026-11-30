// "My AI big three", read like a horoscope's sun, moon and rising sign:
// Sun = the model tier the person trusts (most used for sessions they start),
// Moon = their peak hour, Rising = the agent people see them use most.

import { agentName, hourLabel, percent, tierName } from "./format.js";
import type { ProfileStats } from "./stats.js";

export interface BigThreeSign {
  /** What the sign stands for, e.g. "Sun, the model I trust". */
  label: string;
  /** The value, e.g. "Opus". */
  value: string;
  /** One line, first person. */
  detail: string;
}

export interface BigThree {
  sun?: BigThreeSign;
  moon?: BigThreeSign;
  rising?: BigThreeSign;
}

export function readBigThree(stats: ProfileStats): BigThree {
  const out: BigThree = {};
  const tier = stats.topLevelModelTiers[0];
  if (tier) {
    out.sun = {
      label: "Sun, the model I trust",
      value: tierName(tier.key),
      detail: `Runs ${percent(tier.share)} of the sessions I start`,
    };
  }
  if (stats.peakHour !== undefined) {
    const count = stats.heatmap.reduce((sum, day) => sum + day[stats.peakHour!], 0);
    out.moon = {
      label: "Moon, the hour I'm most myself",
      value: hourLabel(stats.peakHour),
      detail: `My busiest hour, ${count} session${count === 1 ? "" : "s"} started`,
    };
  }
  const [first, second] = stats.agents;
  if (first) {
    out.rising = {
      label: "Rising, what people see first",
      value: agentName(first.key),
      detail:
        second === undefined
          ? "Every session I start"
          : `${percent(first.share)} of sessions, ${agentName(second.key)}${stats.agents.length > 2 ? " and others" : ""} for the rest`,
    };
  }
  return out;
}
