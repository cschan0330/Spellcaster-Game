import Head from "next/head";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import AimCanvas from "../components/AimCanvas";
import { MusicToggle } from "../components/ThemeMusic";
import { loadRecognizer, rasterize } from "../lib/spellcaster-recognizer";
import { canRematchPvp, pvpHP } from "../lib/spellcaster-pvp";
import { focusAt } from "../lib/spellcaster-game";

const Scene = dynamic(() => import("../components/DuelScene"), { ssr: false });
const sessionKey = "spellcaster-pvp-session";
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), value => value.toString(16).padStart(2, "0")).join("");

function OpponentDrawing({ bitmap }) {
  const canvas = useRef(null);
  useEffect(() => {
    const context = canvas.current.getContext("2d");
    const image = context.createImageData(28, 28);
    const bytes = atob(bitmap);
    for (let i = 0; i < bytes.length; i++) {
      image.data.set([255, 248, 225, bytes.charCodeAt(i)], i * 4);
    }
    context.putImageData(image, 0, 0);
  }, [bitmap]);
  return <canvas className="pvp-drawing" ref={canvas} width={28} height={28} aria-label="Opponent’s drawn rune" />;
}

export default function Pvp() {
  const [connection, setConnection] = useState(null);
  const [queueToken, setQueueToken] = useState(null);
  const [room, setRoom] = useState(null);
  const [code, setCode] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [runeNotice, setRuneNotice] = useState(null);
  const [notice, setNotice] = useState("");
  const predict = useRef(null);
  const current = useRef(null);
  const controls = useRef(null);
  const view = useRef({ yaw: 0, pitch: 0, sensitivity: 1 });
  const portrait = useRef(null);
  const pauseDialog = useRef(null);
  const relockOnResume = useRef(false);
  const onUnlock = useRef(() => {
    if (!current.current || ["waiting", "over"].includes(current.current.phase)) return;
    relockOnResume.current = true;
    setMenuOpen(true);
  });

  async function request(action, credentials, extra = {}, signal) {
    const response = await fetch("/api/pvp", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...credentials, ...extra }), signal });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
  }

  function receive(data) {
    if (current.current && (current.current.code !== data.room.code || current.current.revision > data.room.revision)) return;
    current.current = data.room;
    setRoom(data.room);
    if (data.room.phase === "over") {
      setMenuOpen(false);
      controls.current?.unlock();
    }
  }

  function reset() {
    try { sessionStorage.removeItem(sessionKey); } catch {}
    current.current = null;
    setRoom(null);
    setConnection(null);
    setQueueToken(null);
    setNotice("");
    relockOnResume.current = false;
    setMenuOpen(false);
  }

  useEffect(() => {
    let mounted = true;
    loadRecognizer().then(model => { if (mounted) { predict.current = model; setReady(true); } })
      .catch(() => { if (mounted) setNotice("Rune recognition could not load. Reload to retry."); });
    try {
      const stored = JSON.parse(sessionStorage.getItem(sessionKey));
      if (stored?.token && stored?.code) setConnection(stored);
    } catch {}
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!connection) return;
    const controller = new AbortController();
    let timer;
    async function sync() {
      try {
        const data = await request("sync", connection, {}, controller.signal);
        if (!controller.signal.aborted) receive(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.status === 404 || error.status === 403) {
          reset();
          setNotice(error.message);
          return;
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(sync, current.current?.phase === "over" ? 750 : 450);
    }
    sync();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [connection]);

  useEffect(() => {
    if (!runeNotice) return;
    const timer = setTimeout(() => setRuneNotice(null), 1150);
    return () => clearTimeout(timer);
  }, [runeNotice]);

  function connect(data, token) {
    const credentials = { token, code: data.room.code, seat: data.seat };
    try { sessionStorage.setItem(sessionKey, JSON.stringify(credentials)); } catch {}
    setQueueToken(null);
    setConnection(credentials);
    setNotice("");
    receive(data);
  }

  useEffect(() => {
    if (!queueToken || connection || busy) return;
    const controller = new AbortController();
    let timer;
    async function syncQueue() {
      try {
        const data = await request("quick-sync", { token: queueToken }, {}, controller.signal);
        if (controller.signal.aborted) return;
        if (data.room) {
          connect(data, queueToken);
          return;
        }
        if (data.expired) {
          setQueueToken(null);
          setNotice("The search expired. Try Quick Match again.");
          return;
        }
        setNotice("");
      } catch {
        if (controller.signal.aborted) return;
        setNotice("Reconnecting to matchmaking…");
      }
      if (!controller.signal.aborted) timer = setTimeout(syncQueue, 1500);
    }
    timer = setTimeout(syncQueue, 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [queueToken, connection, busy]);

  async function enter(action) {
    if (!ready || busy || queueToken || connection) return;
    setBusy(true);
    setNotice("");
    try {
      const token = newToken();
      const data = await request(action, { token, code });
      if (data.room) connect(data, token);
      else if (data.waiting) setQueueToken(token);
    } catch (error) {
      setNotice(error.message || "Could not open the room.");
    } finally { setBusy(false); }
  }

  async function cancelMatch() {
    if (!queueToken || busy) return;
    setBusy(true);
    try {
      const data = await request("quick-cancel", { token: queueToken });
      if (data.room) connect(data, queueToken);
      else {
        setQueueToken(null);
        setNotice("");
      }
    } catch (error) {
      setNotice(error.message || "Could not cancel the search. Try again.");
    } finally { setBusy(false); }
  }

  async function leave() {
    if (busy) return;
    setBusy(true);
    try {
      await request("leave", connection);
      controls.current?.unlock();
      reset();
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }

  async function rematch() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      receive(await request("rematch", connection, { turn: room.turn }));
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  }

  const seat = connection?.seat ?? 0;
  const opponent = 1 - seat;
  const defending = room?.phase === "defend" && room.attacker !== seat;
  const playable = room && !["waiting", "over"].includes(room.phase);
  const matchActive = Boolean(playable);
  const canDraw = ready && playable && !menuOpen &&
    (defending || room.phase === "attack" && room.attacker === seat);

  function openPauseMenu() {
    relockOnResume.current = Boolean(document.pointerLockElement);
    controls.current?.clear();
    setMenuOpen(true);
    controls.current?.unlock();
  }

  function resumeControls() {
    const relock = relockOnResume.current;
    relockOnResume.current = false;
    pauseDialog.current?.close();
    setMenuOpen(false);
    if (relock) controls.current?.lock();
  }

  useEffect(() => {
    if (!matchActive || menuOpen) return;
    function onKeyDown(event) {
      if (event.key !== "Escape" || event.repeat || document.pointerLockElement) return;
      event.preventDefault();
      openPauseMenu();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [matchActive, menuOpen]);

  useEffect(() => {
    const dialog = pauseDialog.current;
    if (!matchActive || !menuOpen || !dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [matchActive, menuOpen]);

  async function draw(points) {
    if (!canDraw || reading) return;
    const turn = room.turn;
    setReading(true);
    setRecognizing(true);
    setRuneNotice(null);
    setNotice("");
    try {
      const raster = rasterize(points);
      const result = raster && await predict.current(raster.pixels);
      setRecognizing(false);
      if (!result || result.rune === "none" || result.score < .60) {
        setRuneNotice({ rune: null });
        return;
      }
      setRuneNotice({ rune: result.rune });
      const bitmap = btoa(String.fromCharCode(...raster.pixels.map(value => Math.round(value * 255))));
      const data = await request("cast", connection, { turn, rune: result.rune, bitmap });
      receive(data);
    } catch (error) {
      setNotice(error.message || "Cast could not be sent.");
    } finally {
      setRecognizing(false);
      controls.current?.clear();
      setReading(false);
    }
  }

  const hit = room?.hit;
  const streak = room?.guardStreaks?.[seat] ?? 0;
  const focus = focusAt(streak);
  const settled = Boolean(hit);
  const hitImpact = settled && hit?.damage > 0 ? {
    id: `${room.code}:${room.turn}`, target: hit.target === seat ? "player" : "enemy", elements: [hit.rune],
    strong: hit.damage > 1 || room.hp[hit.target] === 0,
  } : null;
  const enemyPose = room?.hp[opponent] === 0 ? "defeat"
    : settled && hit?.target === opponent && hit.damage > 0 ? "hurt"
    : settled && hit?.target === opponent && !hit.damage ? "defend" : defending ? "cast" : "idle";
  const playerAction = room?.hp[seat] === 0 ? "elimination"
    : settled && hit?.target === seat ? hit.damage ? "damage" : "counter"
    : room?.phase === "defend" && room.attacker === seat ? "cast" : null;

  return <main className="game">
    <Head><title>Spellcaster | PvP</title></Head>
    <section className="arena" aria-label="PvP duel arena">
      <Scene element={room?.players[opponent]?.element ?? "lightning"} player={room?.players[seat]?.element}
        pose={enemyPose} view={view} playerAction={playerAction} impact={hitImpact}
        focus={focus} shieldBroken={Boolean(settled && hit?.target === opponent && hit.shieldBroken)}
        guard={settled && hit?.target === opponent && !hit.damage ? hit.counter : null}
        playerGuard={settled && hit?.target === seat && !hit.damage ? hit.counter : null}
        turn={room?.turn} portraitHost={portrait} />
      <AimCanvas controls={controls} canAim={matchActive && !menuOpen} enabled={Boolean(canDraw)} locked={reading}
        view={view} onUnlock={onUnlock} onRelease={draw} />
      {!room && queueToken ? <div className="modal panel">
        <h1>Quick Match</h1>
        <p role="status">{notice || "Looking for an opponent…"}</p>
        <button disabled={busy} onClick={cancelMatch}>Cancel search</button>
      </div> : !room ? <div className="modal panel">
        <h1>PvP duel</h1>
        <p>{pvpHP} HP each. There is no drawing timer. Release to cast, and chain blocks to build Focused.</p>
        <button className="primary" disabled={!ready || busy || Boolean(connection)} onClick={() => enter("quick-join")}>Quick Match</button>
        <section className="private-room-options" aria-labelledby="private-room-heading">
          <h2 id="private-room-heading">Private duel</h2>
          <button disabled={!ready || busy || Boolean(connection)} onClick={() => enter("create")}>Create room</button>
          <label>Room code<input value={code} maxLength={10} onChange={event => setCode(event.target.value.toUpperCase().trim())} /></label>
          <button disabled={!ready || busy || code.length !== 10 || Boolean(connection)} onClick={() => enter("join")}>Join room</button>
        </section>
        {notice && <p role="status">{notice}</p>}
        <MusicToggle />
        <Link href="/">Back to Spellcaster</Link>
      </div> : room.phase === "waiting" ? <div className="modal panel">
        <h1>Waiting for opponent</h1><p>Share this room code: <strong>{room.code}</strong></p>
        <button disabled={busy} onClick={leave}>Close room</button>
        {notice && <p role="status">{notice}</p>}
      </div> : room.phase === "over" ? <div className="modal panel">
        <h1>{room.winner === seat ? "You win" : room.winner === opponent ? "You lose" : "Match ended"}</h1>
        <p>{room.forfeited ? "A player left the match." : "The round is over."}</p>
        {canRematchPvp(room) && <button className="primary" disabled={!ready || busy || room.rematchReady?.[seat]} onClick={rematch}>
          {room.rematchReady?.[seat] ? "Waiting for opponent…" : "Rematch"}
        </button>}
        {canRematchPvp(room) && room.rematchReady?.[opponent] && <p role="status">Your opponent is ready.</p>}
        {room.rematchClosed && <p role="status">Your opponent returned to the lobby.</p>}
        {notice && <p role="status">{notice}</p>}
        <button disabled={busy} onClick={canRematchPvp(room) ? leave : reset}>Back to lobby</button>
      </div> : <>
        {focus && <div key={streak} className="focus-combo" style={{ color: focus.color }} role="status">
          <span>Focused!</span><span>{streak} guards</span>
        </div>}
        <div className="title-announcement pvp-status" role="status">
          {defending ? "Draw your counter" : room.attacker === seat ? "Draw your attack" : "Opponent’s turn"}
          {hit && ` · ${hit.damage ? `${hit.shieldBroken ? "Shield shattered · " : ""}${hit.damage} damage` : "Blocked"}`}
        </div>
        {defending && room.bitmap && <OpponentDrawing key={room.turn} bitmap={room.bitmap} />}
        {recognizing ? <div className="focus-combo rune-notice rune-reading" role="status" aria-label="Recognizing rune">…</div>
          : runeNotice && <div className={`focus-combo rune-notice ${runeNotice.rune ?? ""}`} role="status">
            {runeNotice.rune ? `${runeNotice.rune[0].toUpperCase()}${runeNotice.rune.slice(1)}!` : "What?"}
          </div>}
        <section className="hud pvp-hud" aria-label="Duel health">
          <meter min="0" max={pvpHP} value={room.hp[seat]} aria-label="Your health" />
          <meter min="0" max={pvpHP} value={room.hp[opponent]} aria-label="Opponent health" />
        </section>
        <div className="pvp-controls">
          <button onClick={() => controls.current?.lock()}>Lock mouse</button>
          <button onClick={openPauseMenu}>Pause</button>
        </div>
        {menuOpen && <dialog ref={pauseDialog} className="consent-dialog panel" aria-labelledby="pvp-pause-title"
          onCancel={event => { event.preventDefault(); relockOnResume.current = false; setMenuOpen(false); }}>
          <h1 id="pvp-pause-title">Pause menu</h1>
          <p>The match continues while this menu is open.</p>
          {notice && <p role="status">{notice}</p>}
          <div className="row actions">
            <button className="primary" onClick={resumeControls}>Resume controls</button>
            <MusicToggle />
            <button disabled={busy} onClick={leave}>Leave match</button>
          </div>
        </dialog>}
        {notice && <p className="cast-feedback" role="status">{notice}</p>}
      </>}
    </section>
  </main>;
}
