import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

const musicKey = "spellcaster-theme-music";
const mainTheme = "/assets/audio/village-consort.mp3";
const MusicContext = createContext(null);

export function ThemeMusic({ children }) {
  const track = useRef(null);
  const enabled = useRef(true);
  const [musicOn, setMusicOn] = useState(true);

  useEffect(() => {
    const audio = track.current;
    audio.volume = .24;
    try {
      enabled.current = localStorage.getItem(musicKey) !== "off";
      setMusicOn(enabled.current);
    } catch {}

    function startOnInteraction(event) {
      if (!enabled.current || !audio.paused || event.target?.closest?.("[data-music-toggle]")) return;
      audio.play().catch(() => {});
    }

    document.addEventListener("click", startOnInteraction, true);
    document.addEventListener("keydown", startOnInteraction, true);
    return () => {
      document.removeEventListener("click", startOnInteraction, true);
      document.removeEventListener("keydown", startOnInteraction, true);
      audio.pause();
    };
  }, []);

  function toggleMusic() {
    const next = !enabled.current;
    enabled.current = next;
    setMusicOn(next);
    try { localStorage.setItem(musicKey, next ? "on" : "off"); } catch {}
    if (next) track.current.play().catch(() => {});
    else track.current.pause();
  }

  const setThemeTrack = useCallback((source = mainTheme) => {
    const audio = track.current;
    if (!audio || audio.getAttribute("src") === source) return;
    audio.pause();
    audio.src = source;
    if (enabled.current) audio.play().catch(() => {});
  }, []);

  return <MusicContext.Provider value={{ musicOn, toggleMusic, setThemeTrack }}>
    <audio ref={track} src={mainTheme} preload="none" loop />
    {children}
  </MusicContext.Provider>;
}

export function useThemeTrack() {
  return useContext(MusicContext).setThemeTrack;
}

export function MusicToggle() {
  const { musicOn, toggleMusic } = useContext(MusicContext);
  return <button type="button" data-music-toggle aria-pressed={musicOn} onClick={toggleMusic}>
    {musicOn ? "Music on" : "Music off"}
  </button>;
}
