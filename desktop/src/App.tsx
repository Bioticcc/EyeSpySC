import { useEffect, useState, type ReactNode } from "react";

import logo from "./assets/logo.svg";
import { TitleBar } from "./components/TitleBar";
import { APP_VERSION, BUILD_REVISION, formatBuildLabel } from "./appVersion";
import { CountPage } from "./CountPage";
import { HandCountPage } from "./HandCountPage";
import { chooseFolder, homeFolder, IS_MAC, isDesktopShell } from "./native";
import { joinPath, STAINS, trimFolder, type Stain } from "./stats";

type View = Stain | "hand" | "about";

const STAIN_GLYPHS: Record<Stain, ReactNode> = {
  // Half-filled disc: contrast without color.
  grayscale: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" />
    </svg>
  ),
  // A drop of stain.
  silver: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M12 3.2c3.4 4.3 6 7.7 6 10.9a6 6 0 0 1-12 0c0-3.2 2.6-6.6 6-10.9z" />
      <path d="M9.4 14.6a2.7 2.7 0 0 0 2.4 2.6" strokeLinecap="round" />
    </svg>
  ),
  // Two sperm heads, one filled and one empty.
  livedead: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <ellipse cx="7.6" cy="12" rx="3.4" ry="6" transform="rotate(20 7.6 12)" fill="currentColor" />
      <ellipse cx="16.4" cy="12" rx="3.4" ry="6" transform="rotate(20 16.4 12)" />
    </svg>
  ),
};

export default function App() {
  const [view, setView] = useState<View>("grayscale");
  const [resultsParent, setResultsParent] = useState("");

  useEffect(() => {
    if (!isDesktopShell()) return;
    void homeFolder()
      .then((home) => setResultsParent(joinPath(home, "EyeSpySC results")))
      .catch(() => setResultsParent(""));
  }, []);

  const changeResultsFolder = async () => {
    const folder = await chooseFolder("Choose where to save results");
    if (folder) setResultsParent(trimFolder(folder));
  };

  const navButton = (target: View, label: string, glyph: ReactNode) => (
    <button
      key={target}
      type="button"
      className={view === target ? "nav-item active" : "nav-item"}
      aria-current={view === target ? "page" : undefined}
      onClick={() => setView(target)}
    >
      <span aria-hidden="true" className="nav-glyph">
        {glyph}
      </span>
      {label}
    </button>
  );

  return (
    <div className={isDesktopShell() && !IS_MAC ? "desktop-root" : undefined}>
      <TitleBar />
      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand-block">
            <div className="brand-mark">
              <img src={logo} alt="EyeSpySC logo" />
            </div>
            <div>
              <strong>EyeSpySC</strong>
              <span>Sperm counting</span>
            </div>
          </div>
          <nav aria-label="Primary navigation">
            {(Object.keys(STAINS) as Stain[]).map((stain) => navButton(stain, STAINS[stain].label, STAIN_GLYPHS[stain]))}
            {navButton(
              "hand",
              "Hand count",
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="7" cy="7" r="2.2" fill="currentColor" />
                <circle cx="17" cy="6" r="2.2" fill="currentColor" />
                <path d="M12 11l7.5 3-3.3 1.4L14.8 19z" />
              </svg>,
            )}
            {navButton(
              "about",
              "About",
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="12" cy="12" r="8.5" />
                <path d="M12 11v5.5" />
                <circle cx="12" cy="7.8" r="0.6" fill="currentColor" />
              </svg>,
            )}
          </nav>
          <div className="sidebar-foot">
            <span className="version-chip">{formatBuildLabel(APP_VERSION, BUILD_REVISION)}</span>
            <p>Local only. Images never leave this computer.</p>
          </div>
        </aside>

        <main className="main-content" id="main-content">
          {/* The pages stay mounted, so each keeps its images and results. */}
          {(Object.keys(STAINS) as Stain[]).map((stain) => (
            <CountPage
              key={stain}
              stain={stain}
              active={view === stain}
              resultsParent={resultsParent}
              onChangeResultsFolder={changeResultsFolder}
            />
          ))}
          <HandCountPage active={view === "hand"} />
          {view === "about" && (
            <div className="page-stack">
              <div className="about">
                <div className="about-logo">
                  <img src={logo} alt="EyeSpySC logo" />
                </div>
                <div className="panel">
                  <p className="eyebrow">About</p>
                  <h1>EyeSpySC</h1>
                  <p className="lede">
                    Counts sperm using deterministic image processing. No model training, no
                    network access.
                  </p>
                  <dl>
                    <dt>Version</dt>
                    <dd>{formatBuildLabel(APP_VERSION, BUILD_REVISION)}</dd>
                    <dt>Grayscale</dt>
                    <dd>Low-contrast, unstained 20x phase-contrast images</dd>
                    <dt>Silver stain</dt>
                    <dd>Silver-stained 40x bright-field color images</dd>
                    <dt>Live/dead</dt>
                    <dd>20x fluorescence images, live sperm green and dead sperm red</dd>
                    <dt>Hand count</dt>
                    <dd>Left-click sperm, right-click other cells. Counts and points are saved to CSV files</dd>
                    <dt>Counting engine</dt>
                    <dd>The bundled <code>eyespysc</code> command, also usable in a terminal</dd>
                    <dt>License</dt>
                    <dd>MIT · Yan Lab</dd>
                  </dl>
                  <ul>
                    <li>Counts are provisional until checked against expert counts.</li>
                    <li>
                      Each page supports one magnification: 20x for grayscale and live/dead, 40x
                      for silver stain. Extremely crowded frames are out of scope.
                    </li>
                    <li>Counts are less accurate on crowded images with overlapping sperm, and on samples known to contain abnormal sperm.</li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
