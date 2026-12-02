import { AI_AXES, AI_TYPES, type AiType, getAiType, typePalette } from "@membral/core";
import { REPO_URL } from "../_landing/content";
import { InstallBlock } from "../_landing/install-block";
import { FIND_TYPE, lettersOf, neighbours, PROFILE_COMMAND, TYPE_PAGE, TYPES_PAGE, typePath } from "./content";
import { LetterTile, TypeEmblem, typeVars } from "./type-art";
import s from "./types.module.css";

// /types and /types/[code] in the landing's system (the `.landing` scope, via the shared PageShell). The type copy
// comes from @membral/core; page-level words from ./content.ts. Layout is in ./types.module.css: hairlines, square
// corners, no shadow, the accent only for links and the one marked letter. A type page is drawn in its type's colours
// (typeVars), with the hero laid out like the share card: the type on its colour, the emblem, the command on paper.

// ---- /types ----

export function TypesHero() {
  return (
    <header className="phero wrap">
      <p className="lbl">[ {TYPES_PAGE.kicker} ]</p>
      <h1 id="types-h1">{TYPES_PAGE.heading}</h1>
      <p className="sub">{TYPES_PAGE.lede}</p>
    </header>
  );
}

const AXIS_NOTES: Partial<Record<string, string>> = {
  model: TYPES_PAGE.modelNote,
  rhythm: TYPES_PAGE.rhythmNote,
};

export function HowItWorks() {
  return (
    <section className="sec" aria-labelledby="how-h">
      <div className="wrap">
        <h2 id="how-h">{TYPES_PAGE.howHeading}</h2>
        <p>{TYPES_PAGE.how}</p>
        <figure className="fig">
          <span className="lbl">
            [ <span className="figno" /> · {TYPES_PAGE.axesFig} ]
          </span>
          <h3 className="sr">{TYPES_PAGE.axesHeading}</h3>
          <ol className={s.axes}>
            {AI_AXES.map((a) => (
              <li key={a.id} className={s.axis}>
                <h4 className={s.axisQ}>{a.question}</h4>
                <p className={s.measure}>
                  <span className="lbl">{TYPES_PAGE.measureLabel}</span> {a.measure}
                  {AXIS_NOTES[a.id] ? ` ${AXIS_NOTES[a.id]}` : null}
                </p>
                <div className={s.sides}>
                  {[a.left, a.right].map((side) => (
                    <div key={side.letter} className={s.side}>
                      <span className={s.letter} aria-hidden="true">
                        {side.letter}
                      </span>
                      <span className={s.sideName}>
                        <span className="sr">{side.letter}, </span>
                        {side.name}
                      </span>
                      <span className={s.sideLine}>{side.line}</span>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </figure>
      </div>
    </section>
  );
}

function TypeCard({ t }: { t: AiType }) {
  return (
    <a className={s.card} href={typePath(t.code)} style={typeVars(t.code)}>
      <TypeEmblem code={t.code} className={s.cardArt} />
      <span className={s.cardText}>
        <span className={s.cardCode}>{t.code}</span>
        <span className={s.cardName}>{t.name}</span>
        <span className={s.cardTag}>{t.tagline}</span>
      </span>
    </a>
  );
}

export function TypeGrid() {
  return (
    <section className="sec" aria-labelledby="grid-h">
      <div className="wrap">
        <h2 id="grid-h">{TYPES_PAGE.gridHeading}</h2>
        <figure className="fig">
          <span className="lbl">
            [ <span className="figno" /> · {TYPES_PAGE.gridFig} ]
          </span>
          <ul className={s.grid}>
            {AI_TYPES.map((t) => (
              <li key={t.code}>
                <TypeCard t={t} />
              </li>
            ))}
          </ul>
          <figcaption>{TYPES_PAGE.gridCaption}</figcaption>
        </figure>
      </div>
    </section>
  );
}

export function FindYourType({ last = false }: { last?: boolean }) {
  return (
    <section className={last ? "sec closing-p" : "sec"} aria-labelledby="find-h">
      <div className="wrap">
        <h2 id="find-h">{FIND_TYPE.heading}</h2>
        <div className={s.find}>
          <InstallBlock
            command={PROFILE_COMMAND}
            id="find"
            label={FIND_TYPE.label}
            copyLabel={FIND_TYPE.copyLabel}
            copied={FIND_TYPE.copied}
            note={FIND_TYPE.note}
          />
          <p className={s.star}>
            {FIND_TYPE.starLead} <a href={REPO_URL}>{FIND_TYPE.starLink}</a> {FIND_TYPE.starAfter}
          </p>
        </div>
      </div>
    </section>
  );
}

// ---- /types/[code] ----

export function TypeHero({ t }: { t: AiType }) {
  const letters = lettersOf(t.code);
  return (
    <header className={s.hero}>
      <div className={`wrap ${s.heroGrid}`}>
        <div className={s.heroText}>
          <p className={s.heroLbl}>[ {TYPE_PAGE.kicker} ]</p>
          <p className={s.heroCode}>{t.code}</p>
          <h1 id="type-h1">{t.name}</h1>
          <p className={s.heroHead}>{t.headline}</p>
          <ol className={s.chips} aria-label={`${t.code}, letter by letter`}>
            {letters.map((l) => (
              <li key={l.axis.id} className={s.chip}>
                <span className={s.chipLetter} aria-hidden="true">
                  {l.side.letter}
                </span>
                <span className="sr">{l.side.letter}, </span>
                {l.side.name}
              </li>
            ))}
          </ol>
        </div>
        <TypeEmblem code={t.code} letters className={s.heroArt} />
      </div>
      <div className={s.band}>
        <p className={`wrap ${s.invite}`}>
          <strong>{TYPE_PAGE.inviteLead}</strong> {TYPE_PAGE.inviteBody} <code>{PROFILE_COMMAND}</code>{" "}
          <a href="#find-h">{TYPE_PAGE.inviteLink}</a>
        </p>
      </div>
    </header>
  );
}

export function TypeLetters({ t }: { t: AiType }) {
  const palette = typePalette(t.code);
  return (
    <section className="sec" aria-labelledby="letters-h">
      <div className="wrap">
        <h2 id="letters-h">{TYPE_PAGE.lettersHeading}</h2>
        <figure className="fig">
          <span className="lbl">
            [ <span className="figno" /> · {TYPE_PAGE.lettersFig} ]
          </span>
          <ol className={s.letters}>
            {lettersOf(t.code).map((l) => (
              <li key={l.axis.id} className={s.letterRow}>
                <span className={s.letterTile}>
                  <LetterTile letter={l.side.letter} palette={palette} size={56} />
                </span>
                <div>
                  <h3 className={s.letterName}>
                    <span className="sr">{l.side.letter}, </span>
                    {l.side.name}
                  </h3>
                  <p className={s.letterAxis}>{l.axis.question}</p>
                  <p className={s.letterLine}>{l.side.line}</p>
                  <p className={s.flip}>
                    {TYPE_PAGE.otherSide} {l.other.name}, as in{" "}
                    <a href={typePath(l.flip.code)}>
                      {l.flip.code} · {l.flip.name}
                    </a>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </figure>
      </div>
    </section>
  );
}

export function TypeBody({ t }: { t: AiType }) {
  return (
    <>
      <section className="sec" aria-labelledby="work-h">
        <div className="wrap">
          <h2 id="work-h">{TYPE_PAGE.howHeading}</h2>
          <p className={s.persona}>
            <span className="lbl">{TYPE_PAGE.personaLabel}</span> {t.persona}
          </p>
          <p>{t.howYouWork}</p>
        </div>
      </section>
      <section className="sec" aria-label={`${TYPE_PAGE.strengthsHeading} and ${TYPE_PAGE.blindSpotsHeading.toLowerCase()}`}>
        <div className={`wrap ${s.two}`}>
          <div>
            <h2 id="strengths-h">{TYPE_PAGE.strengthsHeading}</h2>
            <ul className={s.list} aria-labelledby="strengths-h">
              {t.strengths.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
          <div>
            <h2 id="blind-h">{TYPE_PAGE.blindSpotsHeading}</h2>
            <ul className={`${s.list} ${s.blind}`} aria-labelledby="blind-h">
              {t.blindSpots.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <section className="sec" aria-labelledby="tip-h">
        <div className="wrap">
          <h2 id="tip-h">{TYPE_PAGE.tipHeading}</h2>
          <p className={s.tip}>{t.tip}</p>
        </div>
      </section>
    </>
  );
}

export function TypePairs({ t }: { t: AiType }) {
  const pairs = t.worksBestWith.map((c) => getAiType(c)).filter((x): x is AiType => x !== undefined);
  return (
    <section className="sec" aria-labelledby="pairs-h">
      <div className="wrap">
        <h2 id="pairs-h">{TYPE_PAGE.pairsHeading}</h2>
        <p>{TYPE_PAGE.pairsNote}</p>
        <ul className={s.pairs}>
          {pairs.map((p) => (
            <li key={p.code}>
              <TypeCard t={p} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function TypePager({ t }: { t: AiType }) {
  const { prev, next } = neighbours(t.code);
  return (
    <nav className="wrap" aria-label={TYPE_PAGE.pagerLabel}>
      <ul className={s.pager}>
        <li>
          <a href={typePath(prev.code)} rel="prev">
            <span className="lbl">{TYPE_PAGE.prev}</span>
            <span className={s.pagerName}>
              {prev.code} · {prev.name}
            </span>
          </a>
        </li>
        <li className={s.pagerAll}>
          <a href="/types">{TYPE_PAGE.all}</a>
        </li>
        <li className={s.pagerNext}>
          <a href={typePath(next.code)} rel="next">
            <span className="lbl">{TYPE_PAGE.next}</span>
            <span className={s.pagerName}>
              {next.code} · {next.name}
            </span>
          </a>
        </li>
      </ul>
    </nav>
  );
}
