import { useEffect, useRef, useState } from "react";

const MAX_BYTES = 24 * 1024 * 1024;

export function TrackCredit({ track }) {
  return <span className="track-credit">
    {track.artist && <span>{track.artist} · </span>}
    {track.licenseUrl ? <a href={track.licenseUrl} target="_blank" rel="noreferrer">{track.license}</a> : track.license}
    {" · "}<a href={track.source} target="_blank" rel="noreferrer">{track.provider || "Wikimedia Commons"}</a>
  </span>;
}

export default function SoloLoopMusic({ onLoad, loadedTrack }) {
  const request = useRef(null);
  const [query, setQuery] = useState("");
  const [tracks, setTracks] = useState([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(null);
  const [message, setMessage] = useState("");

  useEffect(() => () => request.current?.abort(), []);

  async function search(event) {
    event.preventDefault();
    const text = query.trim();
    if (!text || loading) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearching(true);
    setTracks([]);
    setMessage("");
    try {
      const response = await fetch("/api/solo-loop/music?q=" + encodeURIComponent(text), { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Music search failed.");
      if (controller.signal.aborted) return;
      setTracks(data.tracks);
      if (!data.tracks.length) setMessage("No downloadable tracks found. Try a song title or an instrument.");
      else if (data.partial?.length) setMessage(data.partial.join(", ") + " temporarily unavailable. Other results are shown.");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error.message);
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  async function load(track) {
    if (loading || searching) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(track.id);
    setMessage("");
    try {
      const response = await fetch("/api/solo-loop/music?file=" + encodeURIComponent(track.id), { signal: controller.signal });
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || "The recording could not be loaded."); }
      if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("This recording is larger than 24 MB.");
      const media = await response.blob();
      if (!media.size || media.size > MAX_BYTES) throw new Error("This recording is empty or larger than 24 MB.");
      if (!controller.signal.aborted) onLoad(new File([media], track.filename, { type: track.type }), track);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error.message);
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  return <section className="music-library" aria-label="Downloadable music">
    <form className="music-search" onSubmit={search}>
      <label className="field" htmlFor="music-search-input">Search music</label>
      <div className="music-search-row">
        <input id="music-search-input" type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Try acoustic guitar" maxLength={120} />
        <button type="submit" className="search-video" disabled={!query.trim() || searching || !!loading}>
          {searching ? "Searching…" : "Search"}
        </button>
      </div>
    </form>
    {message && <p className="music-feedback" role="status">{message}</p>}
    <ul className="music-results" aria-label="Music results">
      {tracks.map(track => <li key={track.id}>
        <div className="music-result-title"><strong>{track.title}</strong><TrackCredit track={track} /></div>
        <button type="button" disabled={!!loading || loadedTrack?.id === track.id} onClick={() => load(track)}>
          {loading === track.id ? "Loading…" : loadedTrack?.id === track.id ? "Loaded" : "Download & load"}
        </button>
      </li>)}
    </ul>
  </section>;
}
