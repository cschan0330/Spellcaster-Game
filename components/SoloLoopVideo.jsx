import { useEffect, useRef, useState } from "react";

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

export default function SoloLoopVideo({ onLocalClip, linkedTransport, onClose }) {
  const preview = useRef(null);
  const localVideo = useRef(null);
  const camera = useRef(null);
  const recorder = useRef(null);
  const clipUrl = useRef("");
  const mounted = useRef(false);
  const [video, setVideo] = useState(null);
  const [recording, setRecording] = useState(false);
  const [openingCamera, setOpeningCamera] = useState(false);
  const [videoError, setVideoError] = useState("");
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      stopTracks(camera.current);
      if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
    };
  }, []);

  useEffect(() => {
    if (recording && preview.current) preview.current.srcObject = camera.current;
  }, [recording]);

  const linked = video?.type === "local" && video.url === linkedTransport.url && !recording;
  useEffect(() => {
    const element = localVideo.current;
    if (!linked || !element) return;
    if (element.playbackRate !== linkedTransport.speed / 100) element.playbackRate = linkedTransport.speed / 100;
    if (element.readyState && Math.abs(element.currentTime - linkedTransport.position) > .16) {
      element.currentTime = Math.min(linkedTransport.position, element.duration || linkedTransport.position);
    }
    if (linkedTransport.playing && element.paused) element.play().catch(() => {});
    if (!linkedTransport.playing && !element.paused) element.pause();
  }, [linked, linkedTransport]);

  function closeVideo() {
    if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
    clipUrl.current = "";
    setVideo(null);
    setVideoError("");
    onLocalClip(null);
  }

  function openClip(blob, title) {
    closeVideo();
    clipUrl.current = URL.createObjectURL(blob);
    setVideo({ type: "local", url: clipUrl.current, title });
    onLocalClip({ blob, url: clipUrl.current, title });
  }

  async function recordTake() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setVideoError("Camera recording is unavailable in this browser.");
      return;
    }
    setOpeningCamera(true);
    setVideoError("");
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (!mounted.current) {
        stopTracks(stream);
        return;
      }
      const capture = new MediaRecorder(stream);
      const chunks = [];
      capture.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      capture.onerror = () => {
        chunks.length = 0;
        if (mounted.current) setVideoError("The practice take could not be recorded.");
      };
      capture.onstop = () => {
        stopTracks(stream);
        camera.current = null;
        recorder.current = null;
        if (!mounted.current) return;
        setRecording(false);
        if (chunks.length) openClip(new Blob(chunks, { type: capture.mimeType || chunks[0].type }), "Practice take");
      };
      capture.start(1000);
      camera.current = stream;
      recorder.current = capture;
      setRecording(true);
    } catch {
      stopTracks(stream);
      if (mounted.current) setVideoError("Camera or microphone access was unavailable.");
    } finally {
      if (mounted.current) setOpeningCamera(false);
    }
  }

  return <section className="video-screen" aria-label="Local practice video">
    <div className="video-toolbar">
      <button type="button" onClick={() => { closeVideo(); onClose(); }}>Back to music</button>
      <label className="file-button">Open video<input type="file" accept="video/*" disabled={recording || openingCamera}
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) openClip(file, file.name);
          event.target.value = "";
        }} /></label>
      {recording
        ? <button type="button" className="recording-take" onClick={() => recorder.current?.state === "recording" && recorder.current.stop()}>Stop recording</button>
        : <button type="button" disabled={openingCamera} onClick={recordTake}>{openingCamera ? "Starting camera…" : "Record take"}</button>}
      {video && !recording && <button type="button" onClick={closeVideo}>Close video</button>}
    </div>
    {videoError && <p className="video-error" role="alert">{videoError}</p>}
    <div className="video-stage" data-video={recording ? "camera" : video?.type || "empty"}>
      {recording ? <video ref={preview} autoPlay muted playsInline aria-label="Camera preview" />
        : video ? <video ref={localVideo} key={video.url} src={video.url} controls={!linked} muted={linked}
          controlsList="nodownload" playsInline preload="metadata" aria-label={video.title}
          onError={() => setVideoError("This video could not be played.")} />
        : <p>Open a local video or record a take.</p>}
    </div>
  </section>;
}
