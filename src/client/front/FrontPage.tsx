import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router";
import type { LoginOptionsResponse } from "../../shared/api";
import type { Theme } from "../../shared/rules";
import { GoogleButton } from "../components/GoogleButton";
import { t } from "../i18n";
import { useApiData } from "../lib/useApiData";
import { leadingPage, pageMotion, PAGE_SCREENS, ringRadius, tornEdge, trackScreens } from "./motion";
import { FRONT_PAGES, FRONT_THEMES, type FrontPageContent } from "./pages";
import "./front.css";

const LAST = FRONT_PAGES.length - 1;

/** How wide a screen in the ring is, for the choice between its two sizes. Phones get the small one, to save data. */
const CARD_SIZES = "(max-width: 900px) 130px, (min-width: 1800px) and (min-height: 1000px) 600px, 320px";

const calmQuery = () => window.matchMedia("(prefers-reduced-motion: reduce)");
function useCalm(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = calmQuery();
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => calmQuery().matches,
  );
}

/**
 * What someone who is not logged in sees at "/", and everyone at "/about": every
 * party theme on a page of its own, torn over the one before it, each with a ring
 * of the app's screens. Scrolling moves it and nothing moves by itself; with
 * reduced motion the pages simply follow each other. People who are logged in get
 * a way back instead of the login.
 */
export default function FrontPage({ loggedIn }: { loggedIn: boolean }) {
  const { state } = useApiData<LoginOptionsResponse>("/api/login-options");
  const google = state.status === "ready" && state.data.google;
  const calm = useCalm();
  const track = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(0);
  const [lead, setLead] = useState(0);
  const [away, setAway] = useState(false);

  // Each page has its own theme. The one on <html> would mix its art into all of them.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const before = root.dataset["theme"];
    delete root.dataset["theme"];
    return () => {
      if (before) root.dataset["theme"] = before;
    };
  }, []);

  const draw = useCallback(() => {
    const [outer, inner] = [track.current, stage.current];
    if (!outer || !inner) return;
    const [width, height] = [inner.clientWidth, calm ? window.innerHeight : inner.clientHeight];
    const scrolled = -outer.getBoundingClientRect().top / height;
    const at = Math.max(0, calm ? scrolled : scrolled / PAGE_SCREENS);
    inner.querySelectorAll<HTMLElement>(".hd-front-page").forEach((page, index) => {
      const { seen, torn, turn } = calm ? { seen: true, torn: 1, turn: 0 } : pageMotion(at, index, FRONT_PAGES[index]!.screens.length);
      page.classList.toggle("is-seen", seen);
      page.style.clipPath = tornEdge(torn, width, height, index * 17);
      const rim = page.previousElementSibling;
      if (rim instanceof HTMLElement) {
        const tearing = seen && torn < 1;
        rim.classList.toggle("is-seen", tearing);
        if (tearing) rim.style.clipPath = tornEdge(torn, width, height, index * 17 + 90, 12);
      }
      if (seen) turnRing(page, turn);
    });
    setNear(calm ? Math.min(LAST, Math.round(at)) : Math.min(LAST, Math.floor(at + 0.5)));
    setLead(calm ? Math.min(LAST, Math.round(at)) : leadingPage(at, FRONT_PAGES.length));
    setAway(at > 0.25 && at < LAST);
  }, [calm]);

  useEffect(() => {
    let frame = 0;
    const ask = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
    };
    ask();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", ask);
      window.removeEventListener("resize", ask);
    };
  }, [draw]);
  // A page that is filled just now gets its place before it is painted.
  useLayoutEffect(draw, [draw, near]);

  // The browser's address bar goes along with the page on screen.
  const theme = FRONT_PAGES[lead]!.theme;
  useEffect(() => {
    const page = stage.current?.querySelectorAll(".hd-front-page")[lead];
    const color = page && getComputedStyle(page).getPropertyValue("--hd-ground-color").trim();
    if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, [lead]);

  const back = (
    <Link to="/" className="hd-btn hd-btn--primary">
      {t("front.back")}
    </Link>
  );
  const enter = loggedIn || google ? <div className="hd-actions">{loggedIn ? back : <GoogleButton purpose="login" />}</div> : null;

  return (
    <>
      <main className="hd-front" ref={track} style={calm ? undefined : { height: `${trackScreens(FRONT_PAGES.length) * 100}svh` }}>
        <div className="hd-front-stage" ref={stage}>
          {FRONT_PAGES.map((page, index) => (
            <FrontSheet key={index} page={page} first={index === 0} filled={Math.abs(index - near) <= 1}>
              {index === 0 ? (
                <>
                  <h1 className="hd-title">{t("signedOut.title")}</h1>
                  <p>{t("signedOut.about")}</p>
                  {enter}
                  <p className="hd-front-small">
                    {loggedIn || google ? null : `${t("signedOut.link")} `}
                    <Link to="/privacy">{t("footer.privacy")}</Link>
                  </p>
                  <p className="hd-front-hint">{t("front.scroll")}</p>
                  <p className="hd-visually-hidden">{t("front.themes", { themes: FRONT_THEMES.map((id) => t(`theme.${id}`)).join(", ") })}</p>
                </>
              ) : index === LAST ? (
                <>
                  <h2 className="hd-title">{t("front.kitchen.title")}</h2>
                  <p>{t("front.kitchen.about")}</p>
                  {enter}
                  <p className="hd-front-small">
                    {loggedIn ? null : `${t(google ? "front.linkOnce" : "signedOut.link")} `}
                    <Link to="/privacy">{t("footer.privacy")}</Link>
                  </p>
                </>
              ) : (
                <>
                  <h2 className="hd-title">{t(`front.${occasion(page)}.title`)}</h2>
                  <p>{t(`front.${occasion(page)}.about`)}</p>
                  <p className="hd-front-small">{t("front.theme", { theme: t(`theme.${page.theme}`) })}</p>
                  {page.theme === "stilllife" ? <p className="hd-front-credit">{t("footer.painting")}</p> : null}
                </>
              )}
            </FrontSheet>
          ))}
        </div>
      </main>
      {enter ? (
        <div className={`hd-front-login${away ? " is-seen" : ""}`} data-theme={theme}>
          {loggedIn ? (
            back
          ) : (
            <a className="hd-btn hd-btn--primary" href="/auth/google/start?for=login">
              {t("front.login")}
            </a>
          )}
        </div>
      ) : null}
    </>
  );
}

/** The first page, in the standard look, has words of its own. */
const occasion = ({ theme }: FrontPageContent) => theme as Exclude<Theme, "everyday">;

/** Puts one screen of the ring in front and shows its name. */
function turnRing(page: HTMLElement, turn: number): void {
  const drum = page.querySelector<HTMLElement>(".hd-front-drum");
  if (!drum) return;
  const cards = [...drum.children] as HTMLElement[];
  const radius = ringRadius(cards.length, cards[0]!.offsetWidth);
  const angle = 360 / cards.length;
  if (drum.dataset["radius"] !== String(radius)) {
    drum.dataset["radius"] = String(radius);
    cards.forEach((card, index) => (card.style.transform = `rotateY(${index * angle}deg) translateZ(${radius}px)`));
  }
  drum.style.transform = `translateZ(${-radius}px) rotateY(${-turn * angle}deg)`;
  const front = Math.max(0, Math.round(turn));
  page.querySelectorAll(".hd-front-name > *").forEach((name, index) => name.classList.toggle("is-seen", index === front));
}

/** One page. Only the one on screen and its neighbours are filled, so their art loads when it is needed. */
function FrontSheet({ page, first, filled, children }: { page: FrontPageContent; first: boolean; filled: boolean; children: ReactNode }) {
  return (
    <>
      {/* The white edge of the torn paper. */}
      {first ? null : <div className="hd-front-rim" data-theme={page.theme} />}
      <section className="hd-front-page" data-theme={page.theme}>
        {filled ? (
          <>
            <div className="hd-ground" aria-hidden="true">
              <div className="hd-ground-rest">
                <div className="hd-ground-pic" />
              </div>
              <div className="hd-ground-art" data-art="party" />
            </div>
            <div className="hd-front-words on-ground">
              <span className="hd-wordmark">{t("app.name")}</span>
              {children}
            </div>
            <div className="hd-front-ring">
              <div className="hd-front-drum">
                {/* Each screen twice, so there is always one on either side. */}
                {[0, 1].flatMap((round) =>
                  page.screens.map(({ src, large, name }) => (
                    <div className="hd-front-card" key={`${name}-${round}`}>
                      <img src={src} srcSet={`${src} 440w, ${large} 880w`} sizes={CARD_SIZES} alt={round === 0 ? t(name) : ""} width={440} height={880} decoding="async" />
                    </div>
                  )),
                )}
              </div>
            </div>
            <p className="hd-front-name" aria-hidden="true">
              {page.screens.map(({ name }) => (
                <span key={name}>{t(name)}</span>
              ))}
            </p>
          </>
        ) : null}
      </section>
    </>
  );
}
