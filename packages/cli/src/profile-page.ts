// Renders a ProfileDocument (profile.json) as one self-contained HTML page:
// the public AI profile, set like membral.me (paper and ink, one oxblood
// accent). Inline CSS, inline SVG, no scripts, no web fonts, no requests:
// the file opens offline and can be hosted anywhere as is. The share images,
// when there are any, are embedded as data URIs for the same reason; the share
// buttons are plain links that only leave the page when clicked.
//
// Every dynamic string goes through esc(). The page reads only the document,
// which holds counts, shares and the optional name and handle the person typed.
import {
  AI_AXES,
  AI_TYPES,
  axisLine,
  type Badge,
  type BigThreeSign,
  compactNumber,
  dollars,
  getAiType,
  groupDigits,
  hourLabel,
  MIN_TOP_LEVEL_SESSIONS,
  type MonthPoint,
  monthName,
  type ProfileDocument,
  type ProfileStats,
  percent,
  type Share,
  shortDate,
  TOKEN_TIERS,
  tagProfileLink,
  tierName,
  tokenScalePosition,
  weekdayName,
  wordNumber,
} from "@membral/core";

const SITE = "https://membral.me";
export const REPO_URL = "https://github.com/surajtripathy07/membral";
/**
 * The command a share post hands the next person. @latest, because npx reuses a copy it cached earlier, which may
 * predate this command.
 */
export const SHARE_COMMAND = "npx membral@latest profile";

/** HTML-escapes text and attribute values. */
export function esc(value: string | number): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function typeUrl(code: string): string {
  return `${SITE}/types/${code.toLowerCase()}`;
}

/**
 * A type link as the profile page itself carries it: tagged, so membral.me can count the visits profile pages
 * send it. Share posts keep the plain typeUrl, since those visits come from someone else's post, not a profile.
 */
export function pageTypeUrl(code: string): string {
  return tagProfileLink(typeUrl(code));
}

// Token values copied from apps/cloud/src/app/globals.css (the single token
// source); the page cannot load it, so the light and dark sets live here.
const CSS = `
:root{color-scheme:light dark;--bg:#f6f3ec;--panel:#fbf9f4;--sunk:#efeadf;--line:#ddd6c8;--ink:#1c1a17;--ink2:#3f3a33;--mute:#6b655c;--acc:#8a2b1f;--accsoft:#f1e7df;--accink:#fbf9f4;--amber:#9a4e17;
--serif:"Source Serif 4","Source Serif Pro",Georgia,"Times New Roman",serif;--sans:"IBM Plex Sans",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#1b1a17;--panel:#23211d;--sunk:#2c2a25;--line:#3a362f;--ink:#ece6da;--ink2:#cfc8ba;--mute:#a39b8d;--acc:#d98a7a;--accsoft:#332824;--accink:#1b1a17;--amber:#d9924f}}
*{box-sizing:border-box;min-width:0}
html,body{margin:0;background:var(--bg);color:var(--ink)}
body{font:16px/1.6 var(--sans);overflow-x:clip;-webkit-text-size-adjust:100%}
h1,h2,.big,.three b,.t b,.badge b,.tfacts b{font-family:var(--serif)}
h1,h2,.big{letter-spacing:-.01em;line-height:1.1;margin:0}
h1{font-size:clamp(30px,5.4vw,44px);font-weight:700;text-wrap:balance}
h2{font-size:clamp(22px,3vw,28px);font-weight:700;text-wrap:balance;margin-bottom:6px}
a{color:var(--acc)}
a:focus-visible{outline:2px solid var(--acc);outline-offset:3px}
.band{padding-block:clamp(26px,4vw,52px);padding-inline:max(5vw,16px)}
.band.tight{padding-top:0}
.wrap{max-width:1120px;margin:0 auto}
.note{font-size:13px;color:var(--mute)}
.lede{color:var(--ink2);max-width:62ch;margin:6px 0 0}
.top{display:grid;grid-template-columns:auto minmax(0,1fr);gap:20px;align-items:center}
.avatar{width:72px;height:72px;border-radius:50%;border:1px solid var(--line);background:var(--panel);display:grid;place-items:center;font:700 30px var(--serif);color:var(--acc)}
.avatar.small{font-size:22px}
.who{color:var(--mute);font-size:15px;margin:0 0 4px}
.handle{color:var(--mute);font-size:15px;margin-top:6px}
.arch{display:inline-flex;gap:8px;align-items:center;margin-top:10px;padding:4px 10px;border-radius:3px;background:var(--accsoft);color:var(--acc);font-weight:600;font-size:15px;text-decoration:none}
.figs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:4px;overflow:hidden;margin-top:26px}
.fig1{background:var(--panel);padding:16px 18px}
.big{font-size:clamp(30px,4.2vw,40px);font-weight:700;white-space:nowrap;font-variant-numeric:lining-nums}
.fig1 p{margin:4px 0 0;color:var(--mute);font-size:14px;line-height:1.35}
.figcost{grid-column:1/-1;margin:0;background:var(--panel);padding:12px 18px;color:var(--mute);font-size:15px}.figcost b{font:700 20px var(--serif);color:var(--acc)}
.figsnote{margin:8px 0 0}
@media (min-width:1240px){.figs{grid-template-columns:repeat(6,minmax(0,1fr))}}
@media (max-width:560px){.figs{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:360px){.figs{grid-template-columns:minmax(0,1fr)}}
.heat,.card{background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:18px}
.heat{margin-top:22px}
.hhead{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 20px;align-items:baseline}
.hhead h2{font-size:22px}
.grid{display:grid;grid-template-columns:2.6em repeat(16,minmax(0,1fr));gap:3px;margin-top:14px}
.grid .c{aspect-ratio:1;border-radius:2px;background:var(--sunk)}
.grid .r,.grid .h{font-size:13px;color:var(--mute)}
.grid .r{align-self:center}.grid .h{text-align:center;white-space:nowrap}
.legend{display:flex;align-items:center;gap:8px;margin-top:12px;font-size:13px;color:var(--mute)}
.legend i{flex:0 1 160px;height:10px;border-radius:2px;background:linear-gradient(90deg,var(--sunk),var(--acc))}
.two{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:22px}
.chart{margin-top:14px}
.chart svg{display:block;width:100%;height:200px}
.months{display:grid;gap:0;margin-top:6px;font-size:13px;color:var(--mute);text-align:center}
.months span{white-space:nowrap;overflow:hidden}
.key{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;font-size:13px;color:var(--mute)}
.key i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
.rows{display:grid;gap:10px;margin-top:12px}
.rows+.rows{margin-top:20px}
.row{display:grid;grid-template-columns:7.5em minmax(0,1fr) 3.2em;gap:10px;align-items:center;font-size:15px}
.bar{height:10px;border-radius:2px;background:var(--sunk);overflow:hidden}
.bar i{display:block;height:100%}
.row .v{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--mute)}
.type{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:22px;margin-top:14px}
.code{font:500 clamp(52px,9vw,84px)/1 var(--mono);letter-spacing:.04em;color:var(--acc)}
.axes{display:grid;gap:14px}
.ax{display:grid;gap:4px}
.axl{display:flex;justify-content:space-between;gap:10px;font-size:14px;color:var(--mute)}
.axl b{color:var(--ink)}
.axl .on{color:var(--acc)}
.track{position:relative;height:8px;border-radius:2px;background:var(--sunk);border:1px solid var(--line);margin:4px 0}
.track::after{content:"";position:absolute;left:50%;top:-4px;bottom:-4px;width:1px;background:var(--line)}
.track i{position:absolute;top:-6px;width:18px;height:18px;border-radius:50%;background:var(--acc);border:3px solid var(--bg);transform:translateX(-50%);z-index:1}
.ax p{margin:0;font-size:14px;color:var(--ink2)}
.types{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:16px}
.t{display:block;background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:10px 12px;text-decoration:none;color:var(--ink)}
.t b{display:block;font-size:17px}
.t span{font-size:13px;color:var(--mute)}
.t.me{background:var(--accsoft);border-color:var(--acc)}
.t.me b{color:var(--acc)}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:16px}
.three div{background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:16px}
.three b{display:block;font-size:26px;line-height:1.15;margin:2px 0 4px}
.three span{font-size:14px;color:var(--mute)}
.tokhead{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 20px;align-items:baseline}
.tscale{position:relative;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:3px;margin:34px 0 8px}
.tier{background:var(--sunk);padding:10px 10px 8px;border-radius:2px}
.tier b{display:block;font-size:15px}
.tier span{font-size:13px;color:var(--mute)}
.tier.on{background:var(--acc);color:var(--accink)}.tier.on span{color:var(--accink)}
.pin{position:absolute;top:-28px;transform:translateX(-50%);font-size:13px;font-weight:600;color:var(--acc);white-space:nowrap}
.pin::after{content:"";position:absolute;left:50%;top:20px;width:2px;height:12px;background:var(--acc)}
.tline{margin:10px 0 0;color:var(--ink2)}
.costnote{margin:14px 0 0;max-width:70ch}
.tfacts{display:grid;grid-template-columns:repeat(auto-fit,minmax(9em,1fr));gap:14px;margin-top:16px}
.tfacts b{display:block;font-size:28px;line-height:1.1}
.tfacts span{font-size:14px;color:var(--mute)}
.badges{display:grid;grid-template-columns:repeat(auto-fit,minmax(15em,1fr));gap:14px;margin-top:18px}
.badge{display:grid;grid-template-columns:48px minmax(0,1fr);gap:14px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:14px}
.badge svg{width:48px;height:48px}
.badge b{font-size:18px;display:block;line-height:1.2}
.badge span{color:var(--mute);font-size:14px}
.share{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.295fr);gap:18px;align-items:start;margin-top:16px}
.share figure{margin:0;display:grid;gap:8px}
.share img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:4px}
.share figcaption{font-size:13px;color:var(--mute)}
.share figcaption a{font-weight:600}
.sharehead{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 20px;justify-content:space-between}
.sharehead h2{display:flex;align-items:center;gap:10px}
.sharehead svg{width:22px;height:22px;flex:none;color:var(--acc)}
.to{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.to a{display:inline-block;padding:7px 14px;border:1px solid var(--line);border-radius:3px;background:var(--panel);color:var(--ink);font-weight:600;font-size:15px;text-decoration:none}
.to a:hover{border-color:var(--acc);color:var(--acc)}
.cta{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding-top:24px}
@media (max-width:760px){.share{grid-template-columns:minmax(0,1fr)}.share .story{max-width:260px}.two,.type{grid-template-columns:minmax(0,1fr)}.types{grid-template-columns:repeat(2,minmax(0,1fr))}.three{grid-template-columns:minmax(0,1fr)}}
@media (max-width:600px){.avatar{width:56px;height:56px;font-size:24px}
.grid{grid-template-columns:2.2em repeat(16,minmax(0,1fr));gap:2px}.grid .h:nth-child(even){visibility:hidden}.grid .r,.grid .h{font-size:11px}
.row{grid-template-columns:6em minmax(0,1fr) 3em}.months .odd{visibility:hidden}.tscale{grid-template-columns:minmax(0,1fr);margin-top:12px}.pin{display:none}}
`;

// ---- small pieces -----------------------------------------------------------

function soFar(doc: ProfileDocument): string {
  return doc.window.year === undefined ? "so far" : `in ${doc.window.year}`;
}

/** 1 → "1 session", 1200 → "1,200 sessions". */
function plural(n: number, word: string): string {
  return `${groupDigits(n)} ${word}${n === 1 ? "" : "s"}`;
}

function title(doc: ProfileDocument): string {
  const what = doc.window.year === undefined ? "AI profile" : `${doc.window.year} with AI agents`;
  return doc.displayName ? `${doc.displayName}'s ${what}` : `My ${what}`;
}

function typeOf(doc: ProfileDocument) {
  return doc.classification.status === "classified" ? getAiType(doc.classification.code) : undefined;
}

/** The headline without its closing full stop, as the page's h1. */
function headline(doc: ProfileDocument): string {
  const type = typeOf(doc);
  return (type?.headline ?? "I build with AI agents.").replace(/\.$/, "");
}

function initials(name: string | undefined): string {
  const letter = name?.trim().match(/\p{L}|\p{N}/u)?.[0];
  return letter ? letter.toUpperCase() : "AI";
}

function hourWord(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "midnight";
  if (h === 12) return "noon";
  return hourLabel(h);
}

function partOfDay(hour: number): string {
  if (hour >= 5 && hour < 12) return "mornings";
  if (hour >= 12 && hour < 17) return "afternoons";
  if (hour >= 17 && hour < 21) return "evenings";
  return "nights";
}

const HEAT_HOURS = 16;

/** The 16-hour window (wrapping past midnight) that holds the most sessions; ties go to the earliest start from 8 AM. */
export function heatWindow(heatmap: readonly (readonly number[])[]): number {
  const perHour = Array.from({ length: 24 }, (_, h) => heatmap.reduce((sum, day) => sum + (day[h] ?? 0), 0));
  let best = 8;
  let bestSum = -1;
  for (let k = 0; k < 24; k++) {
    const start = (8 + k) % 24;
    let sum = 0;
    for (let i = 0; i < HEAT_HOURS; i++) sum += perHour[(start + i) % 24];
    if (sum > bestSum) {
      best = start;
      bestSum = sum;
    }
  }
  return best;
}

/** "Busiest on Monday afternoons", from the busiest weekday x hour cell. */
export function heatHeading(stats: ProfileStats): string {
  let best: { day: number; hour: number; n: number } | undefined;
  stats.heatmap.forEach((hours, day) => {
    hours.forEach((n, hour) => {
      if (n > 0 && (!best || n > best.n)) best = { day, hour, n };
    });
  });
  if (!best) return "No sessions in this window yet";
  return `Busiest on ${weekdayName(best.day)} ${partOfDay(best.hour)}`;
}

function heatColor(n: number, max: number): string {
  if (n <= 0 || max <= 0) return "var(--sunk)";
  const p = Math.round(18 + 82 * Math.sqrt(n / max));
  return `color-mix(in srgb,var(--acc) ${p}%,var(--sunk))`;
}

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function shortHour(h: number): string {
  return `${h % 12 || 12}${h < 12 ? "a" : "p"}`;
}

function renderHeatmap(stats: ProfileStats): string {
  const start = heatWindow(stats.heatmap);
  const hours = Array.from({ length: HEAT_HOURS }, (_, i) => (start + i) % 24);
  const max = Math.max(0, ...stats.heatmap.flat());
  const total = stats.heatmap.flat().reduce((a, b) => a + b, 0);
  const shown = stats.heatmap.reduce((sum, day) => sum + hours.reduce((s, h) => s + day[h], 0), 0);
  let cells = `<span></span>${hours.map((h) => `<span class="h">${shortHour(h)}</span>`).join("")}`;
  stats.heatmap.forEach((day, d) => {
    cells += `<span class="r">${DAY_SHORT[d]}</span>`;
    cells += hours
      .map((h) => {
        const n = day[h];
        const tip = `${weekdayName(d)} ${hourLabel(h)}: ${plural(n, "session")}`;
        return `<span class="c" title="${esc(tip)}" style="background:${heatColor(n, max)}"></span>`;
      })
      .join("");
  });
  const outside = total - shown;
  const range = `${hourWord(start)} to ${hourWord(start + HEAT_HOURS)}`;
  const note = `Sessions started, by weekday and hour, ${range} (${stats.timeZone})${
    outside > 0 ? `; ${outside} more outside these hours` : ""
  }`;
  return `<div class="heat">
    <div class="hhead"><h2>${esc(heatHeading(stats))}</h2><span class="note">${esc(note)}</span></div>
    <div class="grid" role="img" aria-label="${esc(`Sessions started by weekday and hour, ${range}`)}">${cells}</div>
    <div class="legend"><span>quiet</span><i></i><span>busy</span></div>
  </div>`;
}

/**
 * "$12.4K", what the tokens would cost at API list prices, or undefined under a cent (every session on a model the
 * price table doesn't list, or next to nothing).
 */
export function apiCostLabel(stats: ProfileStats): string | undefined {
  return stats.totals.apiCostUsd >= 0.01 ? dollars(stats.totals.apiCostUsd) : undefined;
}

/**
 * The dollar figure for the share text and the images, which travel without the page's note: left off when more
 * than half the tokens ran on models with no list price, where it would mostly undercount.
 */
export function shareCostLabel(stats: ProfileStats): string | undefined {
  const t = stats.totals;
  return t.unpricedTokens * 2 > t.tokens ? undefined : apiCostLabel(stats);
}

/**
 * The six headline counts, in six, three or two even columns as the width allows, so no row is left part-filled.
 * The dollar estimate is a strip across the bottom: a seventh cell would leave a row part-filled at every width.
 */
function renderFigures(doc: ProfileDocument): string {
  const stats = doc.stats;
  const t = stats.totals;
  const cost = apiCostLabel(stats);
  const figs: [string, string][] = [
    [compactNumber(t.tokens), "tokens through my agents"],
    [groupDigits(t.topLevelSessions), "sessions led"],
    [groupDigits(t.subAgents), "sub-agents sent out"],
    [groupDigits(t.toolCalls), "tool calls run"],
    [`${t.aiTurnsPerPrompt.toFixed(1)}×`, "AI turns for every prompt I typed"],
    [groupDigits(t.activeDays), "days with AI at work"],
  ];
  const strip = cost
    ? `<p class="figcost">Those tokens would cost about <b>${esc(cost)}</b> at API list prices, as an estimate${mostlyPriced(stats) ? "" : ", not counting models with no list price"}.</p>`
    : "";
  const left = recentLeftOut(doc);
  return `<div class="figs">${figs
    .map(([v, l]) => `<div class="fig1"><div class="big">${esc(v)}</div><p>${esc(l)}</p></div>`)
    .join("")}${strip}</div>${left ? `<p class="note figsnote">${esc(`These counts ${left}.`)}</p>` : ""}`;
}

/**
 * "leave out the last 7 days, so the page doesn't show my most recent week" ("the last 3 days of 2026" on a --year
 * page whose year ended inside that week), or undefined when nothing recent was left out. Says why
 * `membral profile` counted more sessions than the page shows.
 */
function recentLeftOut(doc: ProfileDocument): string | undefined {
  const days = lastDaysLeftOut(doc);
  return days && `leave out the ${days}, so the page doesn't show my most recent week`;
}

/** Days `membral profile` leaves out by default; fewer only when a --year page's year ended inside them. */
const RECENT_WEEK = 7;

/**
 * "last 7 days", or "last 3 days of 2026" when a --year page's year ended inside the left-out week, since those
 * are not the last days before today. Undefined when nothing recent was left out.
 */
function lastDaysLeftOut(doc: ProfileDocument): string | undefined {
  const n = doc.window.recentDaysLeftOut;
  if (n <= 0) return undefined;
  const ofYear = doc.window.year !== undefined && n < RECENT_WEEK ? ` of ${doc.window.year}` : "";
  return `last ${n === 1 ? "day" : `${n} days`}${ofYear}`;
}

/** True when under 0.5% of the tokens ran on models with no Anthropic list price, as the token section's note says. */
function mostlyPriced(stats: ProfileStats): boolean {
  return stats.totals.unpricedTokens * 200 < stats.totals.tokens;
}

/** The handle shows as plain text, never a link: nothing is hosted under it. */
function renderTop(doc: ProfileDocument): string {
  const type = typeOf(doc);
  const since =
    doc.stats.firstDay && doc.window.year === undefined
      ? `using AI agents since ${monthName(doc.stats.firstDay.slice(0, 7))}`
      : "";
  const handle = doc.handle ? `@${doc.handle}` : "";
  const meta = [handle, since].filter(Boolean).join(" · ");
  const avatar = initials(doc.displayName);
  const pill =
    doc.classification.status === "classified" && type
      ? `<a class="arch" href="${esc(pageTypeUrl(type.code))}">AI type ${esc(type.code)} · ${esc(type.name)}</a>`
      : "";
  return `<div class="top">
    <div class="avatar${avatar.length > 1 ? " small" : ""}" aria-hidden="true">${esc(avatar)}</div>
    <div>
      <p class="who">${esc(title(doc))}</p>
      <h1>${esc(headline(doc))}</h1>
      ${meta ? `<div class="handle">${esc(meta)}</div>` : ""}
      ${pill}
    </div>
  </div>`;
}

function renderAxes(doc: ProfileDocument): string {
  if (doc.classification.status !== "classified") return "";
  return doc.classification.axes
    .map((reading) => {
      const axis = AI_AXES.find((a) => a.id === reading.id)!;
      const side = (s: typeof axis.left, on: boolean) =>
        `<span${on ? ' class="on"' : ""}><b>${esc(s.letter)}</b>${esc(s.name.slice(1))}</span>`;
      const pos = (reading.position * 100).toFixed(1);
      return `<div class="ax">
        <div class="axl">${side(axis.left, reading.side === "left")}${side(axis.right, reading.side === "right")}</div>
        <div class="track" role="img" aria-label="${esc(reading.held ? `${axis.right.name} by default, too few days to read` : reading.side === "left" ? axis.left.name : axis.right.name)}"><i style="left:${pos}%"></i></div>
        <p>${esc(axisLine(reading))}</p>
      </div>`;
    })
    .join("");
}

function renderTypeGrid(code: string | undefined): string {
  return `<div class="types">${AI_TYPES.map(
    (t) =>
      `<a class="t${t.code === code ? " me" : ""}" href="${esc(pageTypeUrl(t.code))}"${t.code === code ? ' aria-current="true"' : ""}><b>${esc(t.code)}</b><span>${esc(t.name)}</span></a>`,
  ).join("")}</div>`;
}

function renderSign(sign: BigThreeSign | undefined): string {
  if (!sign) return "";
  return `<div><span>${esc(sign.label)}</span><b>${esc(sign.value)}</b><span>${esc(sign.detail)}</span></div>`;
}

function renderType(doc: ProfileDocument): string {
  const c = doc.classification;
  const type = typeOf(doc);
  const three = [doc.bigThree.sun, doc.bigThree.moon, doc.bigThree.rising].map(renderSign).join("");
  const bigThree = three ? `<h2 style="margin-top:30px">My AI big three</h2><div class="three">${three}</div>` : "";
  if (c.status !== "classified" || !type) {
    const have = c.status === "not-enough-data" ? c.topLevelSessions : 0;
    const need = c.status === "not-enough-data" ? c.needed : MIN_TOP_LEVEL_SESSIONS;
    return `<h2>My AI type: not enough sessions yet</h2>
  <p class="lede">${esc(`An AI type is read from at least ${need} sessions I started; ${soFar(doc)} there ${have === 1 ? "is 1" : `are ${have}`}. One of these sixteen, soon.`)}</p>
  ${renderTypeGrid(undefined)}
  ${bigThree}`;
  }
  return `<h2>${esc(`My AI type: ${type.code}, ${type.name}`)}</h2>
  <p class="lede">Four letters, like a personality type, read from how my sessions run rather than from a quiz.</p>
  <div class="type">
    <div class="card"><div class="code">${esc(type.code)}</div><p class="lede">${esc(type.persona)}</p><p class="note"><a href="${esc(pageTypeUrl(type.code))}">${esc(`More on ${type.name} at membral.me/types`)}</a></p></div>
    <div class="axes">${renderAxes(doc)}</div>
  </div>
  ${renderTypeGrid(type.code)}
  ${bigThree}`;
}

/** The month with the most sessions and sub-agents together; the first one on a tie. */
function peakMonth(months: readonly MonthPoint[]): MonthPoint | undefined {
  return months.reduce<MonthPoint | undefined>(
    (b, m) => (!b || m.sessions + m.subAgents > b.sessions + b.subAgents ? m : b),
    undefined,
  );
}

/** "Agents went from helpers to a crew in September", or the busiest month. */
export function growthHeading(stats: ProfileStats): string {
  const months = stats.monthly;
  const crew = months.findIndex((m) => m.subAgents > m.sessions && m.sessions > 0);
  if (crew > 0) return `Agents went from helpers to a crew in ${monthName(months[crew].month, false)}`;
  const peak = peakMonth(months);
  if (!peak) return "Sessions each month";
  return crew === 0 ? "A crew of agents from the first month" : `My busiest month was ${monthName(peak.month, false)}`;
}

function renderGrowth(stats: ProfileStats): string {
  const months = stats.monthly;
  const W = 600;
  const H = 200;
  const max = Math.max(1, ...months.map((m) => m.sessions + m.subAgents));
  const bw = W / Math.max(1, months.length);
  const bars = months
    .map((m, i) => {
      const x = (i * bw + bw * 0.14).toFixed(2);
      const w = (bw * 0.72).toFixed(2);
      const hs = (H * m.subAgents) / max;
      const ht = (H * m.sessions) / max;
      const top = Math.max(0, H - hs - ht);
      const tip = `${monthName(m.month)}: ${plural(m.sessions, "session")}, ${plural(m.subAgents, "sub-agent")}`;
      return `<g><title>${esc(tip)}</title><rect x="${x}" y="${(H - hs).toFixed(2)}" width="${w}" height="${hs.toFixed(2)}" fill="var(--amber)"/><rect x="${x}" y="${top.toFixed(2)}" width="${w}" height="${ht.toFixed(2)}" fill="var(--acc)"/></g>`;
    })
    .join("");
  const step = Math.max(1, Math.ceil(months.length / 12));
  const labels = months
    .map((m, i) => {
      const name = monthName(m.month, false).slice(0, 3);
      const yearMark = m.month.endsWith("-01") || i === 0 ? ` ’${m.month.slice(2, 4)}` : "";
      const text = i % step === 0 ? `${name}${months.length > 12 ? yearMark : ""}` : "";
      return `<span${(i / step) % 2 === 1 ? ' class="odd"' : ""}>${esc(text)}</span>`;
    })
    .join("");
  const peak = peakMonth(months);
  const peakNote = peak
    ? `Peak: ${groupDigits(peak.sessions + peak.subAgents)} in ${monthName(peak.month)}`
    : "No sessions yet";
  return `<div class="card">
    <h2>${esc(growthHeading(stats))}</h2>
    <p class="lede">Sessions I started, and the sub-agents they sent out, each month.</p>
    <div class="chart">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Monthly sessions and sub-agents">${bars}</svg>
      <div class="months" style="grid-template-columns:repeat(${Math.max(1, months.length)},minmax(0,1fr))">${labels}</div>
      <div class="key"><span><i style="background:var(--acc)"></i>sessions</span><span><i style="background:var(--amber)"></i>sub-agents</span><span>${esc(peakNote)}</span></div>
    </div>
  </div>`;
}

function shareRows(rows: { label: string; share: number }[], color: string): string {
  return rows
    .map((r) => {
      const p = Math.round(r.share * 100);
      return `<div class="row"><span>${esc(r.label)}</span><span class="bar"><i style="width:${p}%;background:${color}"></i></span><span class="v">${esc(percent(r.share))}</span></div>`;
    })
    .join("");
}

/** "Mostly Ruby, all Claude". */
export function mixHeading(stats: ProfileStats): string {
  const lang = stats.languages.find((l) => l.key !== "Other");
  const other = stats.modelTiers.find((t) => t.key === "other")?.share ?? 0;
  const models =
    stats.modelTiers.length === 0 ? "" : other === 0 ? "all Claude" : other < 0.5 ? "mostly Claude" : "a mix of models";
  const parts = [lang ? `Mostly ${lang.key}` : "", models].filter(Boolean);
  if (parts.length === 0) return "What my agents work in";
  return parts.length === 2 ? `${parts[0]}, ${parts[1]}` : parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
}

function renderMix(stats: ProfileStats): string {
  const langs = stats.languages.map((l: Share) => ({ label: l.key, share: l.share }));
  const tiers = stats.modelTiers.map((t) => ({ label: tierName(t.key).replace(" models", ""), share: t.share }));
  return `<div class="card">
    <h2>${esc(mixHeading(stats))}</h2>
    <p class="lede">Share of files the agents touched, and of all sessions and sub-agents by model tier.</p>
    ${langs.length > 0 ? `<div class="rows">${shareRows(langs, "var(--acc)")}</div>` : ""}
    ${tiers.length > 0 ? `<div class="rows">${shareRows(tiers, "var(--amber)")}</div>` : ""}
    ${otherNote(stats)}
  </div>`;
}

/** Under the model rows when some fall under "Other": it mixes other labs' models with sessions that recorded no model. */
function otherNote(stats: ProfileStats): string {
  if (!stats.modelTiers.some((t) => t.key === "other" && t.share > 0)) return "";
  return `<p class="lede">Other is every model outside Claude, and sessions with no model on record. Counting the top models of other labs too, ${esc(percent(stats.axes.topTierShare))} of the sessions I start run on a top-tier model.</p>`;
}

function renderTokens(doc: ProfileDocument): string {
  const stats = doc.stats;
  const tier = TOKEN_TIERS.find((t) => t.id === doc.tokenmaxxing.tier) ?? TOKEN_TIERS[0];
  const month = doc.tokenmaxxing.month;
  const heading = month
    ? `${tier.name}: ${wordNumber(doc.tokenmaxxing.monthTokens)} tokens in ${monthName(month)}`
    : `${tier.name}: no token counts yet`;
  const pos = (tokenScalePosition(doc.tokenmaxxing.monthTokens) * 100).toFixed(1);
  const scale = TOKEN_TIERS.map(
    (t) =>
      `<div class="tier${t.id === tier.id ? " on" : ""}"><b>${esc(t.name)}</b><span>${esc(t.range)} a month</span></div>`,
  ).join("");
  const pin = month ? `<span class="pin" style="left:${pos}%">${esc(`Me in ${monthName(month, false)}`)}</span>` : "";
  const t = stats.totals;
  const facts: [string, string][] = [
    [compactNumber(t.tokens), stats.firstDay ? `tokens since ${monthName(stats.firstDay.slice(0, 7))}` : "tokens"],
    [percent(t.tokens > 0 ? t.cacheReadTokens / t.tokens : 0), "read back from cache, the cheap kind"],
    [compactNumber(stats.records.bestTokenDay?.count ?? 0), "on my biggest day"],
    [groupDigits(t.daysOver100MTokens), `day${t.daysOver100MTokens === 1 ? "" : "s"} over 100 million`],
  ];
  const cost = apiCostLabel(stats);
  if (cost) facts.splice(1, 0, [cost, "estimated at API list prices"]);
  return `<div class="tokhead"><h2>${esc(heading)}</h2><span class="note">Tokens in my busiest month; each tier ten times the last</span></div>
  <div class="tscale">${scale}${pin}</div>
  <p class="tline">${esc(tier.line)}</p>
  <div class="tfacts">${facts.map(([v, l]) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("")}</div>
  ${cost ? `<p class="note costnote">${esc(costNote(doc))}</p>` : ""}`;
}

/** What the dollar figure is and isn't, under the token facts. */
function costNote(doc: ProfileDocument): string {
  const t = doc.stats.totals;
  const unpriced = t.tokens > 0 ? t.unpricedTokens / t.tokens : 0;
  const leftOut =
    unpriced >= 0.005
      ? ` It leaves out the ${percent(unpriced)} of tokens on models with no Anthropic list price, such as other providers' models.`
      : "";
  return `The dollar figure is an estimate of what these tokens would cost at Anthropic's API list prices as of ${shortDate(doc.apiPricesAsOf)}, cache reads and writes included. It is not a bill: on a subscription the tokens cost nothing extra, and other platforms set their own prices.${leftOut}`;
}

const BADGE_ICON = `<svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" fill="var(--accsoft)" stroke="var(--line)"/><circle cx="26" cy="26" r="15" fill="none" stroke="var(--acc)" stroke-width="4" stroke-dasharray="5 4"/><circle cx="26" cy="26" r="5" fill="var(--acc)"/></svg>`;

function renderBadges(badges: Badge[]): string {
  if (badges.length === 0) return "";
  return `<section class="band tight"><div class="wrap">
  <h2>Badges earned</h2>
  <div class="badges">${badges
    .map((b) => `<div class="badge">${BADGE_ICON}<div><b>${esc(b.title)}</b><span>${esc(b.detail)}</span></div></div>`)
    .join("")}</div>
</div></section>`;
}

/** The PNG bytes of the two share images, as `renderShareCards` makes them. */
export interface PageImages {
  card: Uint8Array;
  story: Uint8Array;
}

function pngDataUri(png: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
}

const SHARE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>`;

/**
 * The words a share post opens with: the type, the sessions and tokens behind it, what those tokens would cost at
 * API list prices, and the command for the next person. Undefined until there is a type. Only counts go in, the same ones the page already shows.
 */
export function shareText(doc: ProfileDocument): string | undefined {
  const type = typeOf(doc);
  if (!type) return undefined;
  const t = doc.stats.totals;
  const name = type.name.replace(/^The /, "the ");
  const cost = shareCostLabel(doc.stats);
  const worth = cost ? ` (about ${cost} at API prices)` : "";
  return `My AI type is ${type.code}, ${name}: ${plural(t.topLevelSessions, "session")} and ${compactNumber(t.tokens)} tokens${worth} ${soFar(doc)}. What's yours? ${SHARE_COMMAND}`;
}

/**
 * Where each share button goes: the site's own compose or share page with the words and the membral.me link for
 * the type filled in. The link's preview is the type page's own 1200 by 630 card, so a post shows a picture with
 * no upload. LinkedIn's documented share page takes only a link, so its button opens the feed's composer with the
 * words and link as text; Facebook's takes only the link. A share link can't carry a file from this page, so the
 * person's own card is downloaded and attached by hand if they want it.
 */
export function shareLinks(text: string, url: string): { site: string; href: string }[] {
  const q = encodeURIComponent;
  const withUrl = q(`${text} ${url}`);
  return [
    { site: "LinkedIn", href: `https://www.linkedin.com/feed/?shareActive=true&text=${withUrl}` },
    { site: "X", href: `https://x.com/intent/tweet?text=${q(text)}&url=${q(url)}` },
    { site: "Bluesky", href: `https://bsky.app/intent/compose?text=${withUrl}` },
    { site: "Threads", href: `https://www.threads.net/intent/post?text=${withUrl}` },
    { site: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${q(url)}` },
  ];
}

/** The two images near the top, each with a download link, and buttons that open each site to post them. */
function renderShare(doc: ProfileDocument, images: PageImages | undefined): string {
  const type = typeOf(doc);
  if (!images || !type) return "";
  const card = pngDataUri(images.card);
  const story = pngDataUri(images.story);
  const links = shareLinks(shareText(doc) ?? "", typeUrl(type.code))
    .map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.site)}</a>`)
    .join("");
  const alt = `${type.code}, ${type.name}: my AI type card`;
  return `<section class="band tight"><div class="wrap">
  <div class="sharehead"><h2>${SHARE_ICON}Share it</h2><p class="note">Each button opens the site with your type, your numbers and a link filled in, and the link shows your type's card. To post your own card instead, download it and attach it.</p></div>
  <div class="to">${links}</div>
  <div class="share">
    <figure><img src="${card}" width="1200" height="630" alt="${esc(alt)}"><figcaption><a href="${card}" download="membral-card.png">Download card.png</a> · 1200 by 630, for posts and link previews</figcaption></figure>
    <figure class="story"><img src="${story}" width="1080" height="1920" alt="${esc(`${alt}, tall, for stories`)}"><figcaption><a href="${story}" download="membral-story.png">Download story.png</a> · for stories</figcaption></figure>
  </div>
</div></section>`;
}

function renderHead(doc: ProfileDocument): string {
  const type = typeOf(doc);
  const pageTitle = type ? `${title(doc)}: ${type.code} · ${type.name}` : title(doc);
  const t = doc.stats.totals;
  const rhythmHeld =
    doc.classification.status === "classified" && doc.classification.axes.some((a) => a.held !== undefined);
  // A held rhythm letter is R by default, so the tagline's "at an even pace" would be a claim the counts don't make.
  const description = type
    ? rhythmHeld
      ? `${headline(doc)}.`
      : `${headline(doc)}. ${type.tagline}`
    : `${headline(doc)}: ${groupDigits(t.topLevelSessions)} sessions and ${compactNumber(t.tokens)} tokens ${soFar(doc)}.`;
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="Membral">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(pageTitle)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="generator" content="Membral">
<style>${CSS}</style>`;
}

/** The whole page, one string; `images` puts the share images on it, with links to post them. */
export function renderProfilePage(doc: ProfileDocument, images?: PageImages): string {
  const s = doc.stats;
  const leftOut = lastDaysLeftOut(doc);
  const range =
    s.firstDay && s.lastDay
      ? `Counts from ${shortDate(s.firstDay)} to ${shortDate(s.lastDay)}, times in ${s.timeZone}.${
          leftOut ? ` The ${leftOut} ${doc.window.recentDaysLeftOut === 1 ? "is" : "are"} left out.` : ""
        }`
      : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
${renderHead(doc)}
</head>
<body>
<section class="band"><div class="wrap">
  ${renderTop(doc)}
  ${renderFigures(doc)}
  ${renderHeatmap(s)}
</div></section>

${renderShare(doc, images)}

<section class="band tight"><div class="wrap">
  ${renderType(doc)}
</div></section>

<section class="band tight"><div class="wrap two">
  ${renderGrowth(s)}
  ${renderMix(s)}
</div></section>

<section class="band tight"><div class="wrap card">
  ${renderTokens(doc)}
</div></section>

${renderBadges(doc.badges)}

<footer class="band"><div class="wrap cta">
  <span>Counts only, never what I wrote. Made with <a href="${esc(tagProfileLink(SITE))}">Membral</a>, where you can find your own AI type. <a href="${esc(tagProfileLink(`${SITE}/types`))}">membral.me/types</a><br>Membral is open source: <a href="${REPO_URL}">star it on GitHub</a> to help more people find it.</span>
  <span class="note">${esc(range)}</span>
</div></footer>
</body>
</html>
`;
}
