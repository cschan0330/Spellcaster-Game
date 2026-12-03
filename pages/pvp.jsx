import Head from "next/head";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import AimCanvas from "../components/AimCanvas";
import { loadRecognizer, rasterize } from "../lib/spellcaster-recognizer";
import { pvpHP } from "../lib/spellcaster-pvp";
import { focusAt } from "../lib/spellcaster-game";

const Scene = dynamic(() => import("../components/DuelScene"), { ssr: false });
const sessionKey = "spellcaster-pvp-session";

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
  const [room, setRoom] = useState(null);
  const [code, setCode] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [time, setTime] = useState(0);
  const predict = useRef(null);
  const current = useRef(null);
  const offset = useRef(0);
  const controls = useRef(null);
  const view = useRef({ yaw: 0, pitch: 0, sensitivity: 1 });
  const portrait = useRef(null);
  const onUnlock = useRef(() => {});

  async function request(action, credentials, extra = {}, signal) {
    const response = await fetch("/api/pvp", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...credentials, ...extra }), signal });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
  }

  function receive(data) {
    if (current.current && (current.current.code !== data.room.code || current.current.revision > data.room.revision)) return;
    offset.current = data.now - Date.now();
    current.current = data.room;
    setRoom(data.room);
    if (data.room.phase === "over") controls.current?.unlock();
  }

  function reset() {
    try { sessionStorage.removeItem(sessionKey); } catch {}
    current.current = null;
    setRoom(null);
    setConnection(null);
    setNotice("");
  }

  useEffect(() => {
    let mounted = true;
    loadRecognizer().then(model => { if (mounted) { predict.current = model; setReady(true); } })
      .catch(() => { if (mounted) setNotice("Rune recognition could not load. Reload to retry."); });
    try {
      const stored = JSON.parse(sessionStorage.getItem(sessionKey));
      if (stored?.token && stored?.code) setConnection(stored);
    } catch {}
    const timer = setInterval(() => setTime(Date.now()), 100);
    return () => { mounted = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!connection || room?.phase === "over") return;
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
      if (!controller.signal.aborted && current.current?.phase !== "over") timer = setTimeout(sync, 850);
    }
    sync();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [connection, room?.phase === "over"]);

  async function enter(action) {
    if (!ready || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), value => value.toString(16).padStart(2, "0")).join("");
      const data = await request(action, { token, code });
      const credentials = { token, code: data.room.code, seat: data.seat };
      try { sessionStorage.setItem(sessionKey, JSON.stringify(credentials)); } catch {}
      setConnection(credentials);
      receive(data);
    } catch (error) {
      setNotice(error.message || "Could not open the room.");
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

  const seat = connection?.seat ?? 0;
  const opponent = 1 - seat;
  const defending = room?.phase === "defend" && room.attacker !== seat;
  const serverTime = time + offset.current;
  const playable = room && !["waiting", "over"].includes(room.phase);
  const canDraw = ready && playable && serverTime < room.deadline && serverTime >= room.opensAt &&
    (defending || room.phase === "attack" && room.attacker === seat);

  async function draw(points) {
    if (!canDraw || reading) return;
    const turn = room.turn;
    setReading(true);
    setNotice("");
    try {
      const raster = rasterize(points);
      const result = raster && await predict.current(raster.pixels);
      if (!result || result.score < .60) {
        setNotice("What?");
        return;
      }
      const bitmap = btoa(String.fromCharCode(...raster.pixels.map(value => Math.round(value * 255))));
      const data = await request("cast", connection, { turn, rune: result.rune, bitmap });
      receive(data);
    } catch (error) {
      setNotice(error.message || "Cast could not be sent.");
    } finally {
      controls.current?.clear();
      setReading(false);
    }
  }

  const hit = room?.hit;
  const streak = room?.guardStreaks?.[seat] ?? 0;
  const focus = focusAt(streak);
  const settled = room?.phase === "result" || room?.phase === "over";
  const hitImpact = settled && hit?.damage > 0 ? {
    id: `${room.code}:${room.turn}`, target: hit.target === seat ? "player" : "enemy", elements: [hit.rune],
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
      <AimCanvas controls={controls} canAim={Boolean(playable)} enabled={Boolean(canDraw)} locked={reading}
        view={view} onUnlock={onUnlock} onRelease={draw} />
      {!room ? <div className="modal panel">
        <h1>Private duel</h1>
        <p>{pvpHP} HP each. Basic hits deal 1 damage, and weaknesses deal 2. Chain blocks to build Focused.</p>
        <button disabled={!ready || busy || Boolean(connection)} onClick={() => enter("create")}>Create room</button>
        <label>Room code<input value={code} maxLength={10} onChange={event => setCode(event.target.value.toUpperCase().trim())} /></label>
        <button disabled={!ready || busy || code.length !== 10 || Boolean(connection)} onClick={() => enter("join")}>Join room</button>
        {notice && <p role="status">{notice}</p>}
        <Link href="/">Back to Spellcaster</Link>
      </div> : room.phase === "waiting" ? <div className="modal panel">
        <h1>Waiting for opponent</h1><p>Share this room code: <strong>{room.code}</strong></p>
        <button disabled={busy} onClick={leave}>Close room</button>
        {notice && <p role="status">{notice}</p>}
      </div> : room.phase === "over" ? <div className="modal panel">
        <h1>{room.winner === seat ? "You win" : room.winner === opponent ? "You lose" : "Match ended"}</h1>
        <p>{room.forfeited ? "A player left the match." : "The round is over."}</p>
        <button onClick={reset}>Back to lobby</button>
      </div> : <>
        {focus && <div key={streak} className="focus-combo" style={{ color: focus.color }} role="status">
          <span>Focused!</span><span>{streak} guards</span>
        </div>}
        <div className="title-announcement pvp-status" role="status">
          {room.phase === "result" ? hit.damage ? `${hit.shieldBroken ? "Shield shattered · " : ""}${hit.damage} damage` : "Blocked"
            : defending ? canDraw ? "Draw your counter" : "Incoming drawing"
            : room.attacker === seat ? "Draw your attack" : "Opponent’s turn"}
          {canDraw && ` · ${Math.max(0, Math.ceil((room.deadline - serverTime) / 1000))}s`}
        </div>
        {defending && room.bitmap && <OpponentDrawing key={room.turn} bitmap={room.bitmap} />}
        <section className="hud pvp-hud" aria-label="Duel health">
          <meter min="0" max={pvpHP} value={room.hp[seat]} aria-label="Your health" />
          <meter min="0" max={pvpHP} value={room.hp[opponent]} aria-label="Opponent health" />
        </section>
        <div className="pvp-controls">
          <button onClick={() => controls.current?.lock()}>Lock mouse</button>
          <button disabled={busy} onClick={leave}>Leave match</button>
        </div>
        {notice && <p className="cast-feedback" role="status">{notice}</p>}
      </>}
    </section>
  </main>;
}
