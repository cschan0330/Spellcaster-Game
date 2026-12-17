import { useEffect, useRef, useState } from "react";

const endpoint = "/api/solo-loop/stems";

async function fetchError(response) {
  const { error } = await response.json().catch(() => ({}));
  return new Error(error || "Guitar isolation is temporarily unavailable.");
}

function delay(signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const aborted = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, 3000);
    signal.addEventListener("abort", aborted, { once: true });
  });
}


async function isolateInBrowser(file, signal, onProgress) {
  const sampleRate = 44100;
  const context = new OfflineAudioContext(2, 1, sampleRate);
  const decoded = await context.decodeAudioData(await file.arrayBuffer());
  signal.throwIfAborted();
  if (decoded.duration > 300) throw new Error("Browser isolation supports recordings up to five minutes.");
  const left = decoded.getChannelData(0).slice();
  const right = decoded.getChannelData(decoded.numberOfChannels > 1 ? 1 : 0).slice();

  return new Promise((resolve, reject) => {
    const worker = new Worker("/solo-loop-trainer/demucs-worker.mjs", { type: "module" });
    function finish(error, stem) {
      signal.removeEventListener("abort", abort);
      worker.terminate();
      if (error) reject(error);
      else resolve(stem);
    }
    function abort() {
      finish(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.progress) onProgress(data.progress);
      else if (data.error) finish(new Error(data.error));
      else if (data.wav) finish(null, new Blob([data.wav], { type: "audio/wav" }));
    };
    worker.onerror = () => finish(new Error("Could not load the browser isolation worker. Try again from a current browser."));
    worker.postMessage({ left, right }, [left.buffer, right.buffer]);
  });
}

export default function SoloLoopIsolation({ file, ready, onReady, browser = false }) {
  const activeRequest = useRef(null);
  const notifyReady = useRef(onReady);
  useEffect(() => { notifyReady.current = onReady; }, [onReady]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    setBusy(false);
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [file]);

  async function isolate(event) {
    event.preventDefault();
    if (!file || !ready || activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    setBusy(true);
    setProgress("");
    setError("");
    try {
      if (browser) {
        const stem = await isolateInBrowser(file, signal, setProgress);
        if (!signal.aborted) notifyReady.current(stem, file);
        return;
      }
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const query = new URLSearchParams({ ext });
      const response = await fetch(endpoint + "?" + query, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file, signal,
      });
      if (!response.ok) throw await fetchError(response);
      const { job } = await response.json();
      if (!job) throw new Error("The local Demucs worker did not accept the isolation request.");

      const deadline = Date.now() + 9 * 60 * 1000;
      while (Date.now() < deadline) {
        await delay(signal);
        const result = await fetch(endpoint + "?" + new URLSearchParams({ job }), { signal });
        if (result.status === 202) continue;
        if (!result.ok) throw await fetchError(result);
        const media = await result.blob();
        if (!media.size) throw new Error("The guitar track was empty.");
        if (!signal.aborted) {
          notifyReady.current(media, file);
        }
        return;
      }
      throw new Error("Separation took too long. Try a shorter recording.");
    } catch (failure) {
      if (!signal.aborted) {
        setError(failure.message);
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setBusy(false);
      }
    }
  }

  return <form className="guitar-isolation" onSubmit={isolate}>
    <button disabled={!file || !ready || busy}
      title={!file || !ready ? "Load music or the demo before isolating." : undefined}
      aria-busy={busy}>{busy ? progress || "Isolating full track…" : "Isolate track"}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
