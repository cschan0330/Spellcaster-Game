import { useEffect, useRef, useState } from 'react';
import { formatTime } from '../lib/solo-loop-trainer.js';

const GRIP_WIDTH = 56;
const TICK_INTERVALS = [.001, .002, .005, .01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function tickLabel(time, interval) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(interval)));
  const rounded = Number(time.toFixed(decimals));
  if (!rounded && !decimals) return '0:00';
  const minutes = Math.floor(rounded / 60);
  const seconds = (rounded % 60).toFixed(decimals).padStart(decimals ? 3 + decimals : 2, '0');
  return minutes + ':' + seconds;
}

export function Timeline(props) {
  const {
    peaks,
    duration,
    left,
    right,
    position,
    start,
    end,
    seek,
    setMarker,
    moveLoop,
    holdViewport
  } = props;
  const canvas = useRef(null);
  const drag = useRef(null);
  const [width, setWidth] = useState(0);
  const span = right - left || 1;
  const percent = time => (time - left) / span * 100;
  const markerVisible = time => duration > 0 && time >= left && time <= right;
  const halfGrip = GRIP_WIDTH / 2;
  let aCenter = clamp(percent(start) / 100 * width, halfGrip, width - halfGrip);
  let bCenter = clamp(percent(end) / 100 * width, halfGrip, width - halfGrip);
  if (markerVisible(start) && markerVisible(end) && width >= GRIP_WIDTH * 2 && bCenter - aCenter < GRIP_WIDTH) {
    const center = clamp((aCenter + bCenter) / 2, GRIP_WIDTH, width - GRIP_WIDTH);
    aCenter = center - halfGrip;
    bCenter = center + halfGrip;
  }

  const desiredInterval = span / Math.max(2, Math.floor(width / 70));
  const interval = TICK_INTERVALS.find(step => step >= desiredInterval) ?? Math.ceil(desiredInterval / 3600) * 3600;
  const ticks = [];
  if (duration && width) {
    for (let index = Math.ceil(left / interval); index * interval <= right; index++) {
      ticks.push(index * interval);
    }
  }
  useEffect(() => {
    const element = canvas.current;
    function draw() {
      const bounds = element.getBoundingClientRect();
      setWidth(bounds.width);
      const width = Math.max(1, Math.round(bounds.width * devicePixelRatio));
      const height = Math.max(1, Math.round(bounds.height * devicePixelRatio));
      element.width = width;
      element.height = height;
      const ctx = element.getContext('2d');
      ctx.fillStyle = '#8fa38d';
      const count = Math.max(1, Math.floor(bounds.width / 3));
      for (let i = 0; i < count; i++) {
        const time = left + i / count * span;
        const peak = peaks[Math.min(peaks.length - 1, Math.floor(time / duration * peaks.length))] ?? 0;
        const bar = Math.max(1, Math.min(peak * 1.65, 1) * height * .8);
        ctx.fillRect(i * width / count, (height - bar) / 2, Math.max(1, width / count * .57), bar);
      }
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [peaks, duration, left, span]);
  function update(event) {
    if (drag.current?.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = (event.clientX - rect.left) / rect.width;
    const time = left + Math.max(0, Math.min(1, relative)) * span;
    const gesture = drag.current;
    if (gesture.kind !== 'seek' && !gesture.moved && Math.abs(event.clientX - gesture.x) < 4) return;
    gesture.moved = true;
    if (gesture.kind === 'seek') seek(time);else {
      const movement = left + relative * span - gesture.anchor;
      if (gesture.kind === 'loop') {
        const delta = Math.max(-gesture.start, Math.min(duration - gesture.end, movement));
        moveLoop(gesture.start + delta, gesture.end + delta);
      } else setMarker(gesture.kind, (gesture.kind === 'A' ? gesture.start : gesture.end) + movement);
    }
  }
  return <><div className="timeline" style={{ '--grip-width': GRIP_WIDTH + 'px' }} role="group" tabIndex={0} aria-label="Waveform timeline. Use left and right arrows to seek." onKeyDown={event => {
    if (event.target !== event.currentTarget || !duration) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.shiftKey ? 1 : .1;
    seek(position + (event.key === 'ArrowLeft' ? -step : step));
  }} onPointerDown={event => {
    if (!duration || event.button !== 0 || drag.current) return;
    const target = event.target;
    const marker = target.closest('[data-marker]')?.dataset.marker;
    const kind = marker ?? (target.closest('.selection') ? 'loop' : 'seek');
    const rect = event.currentTarget.getBoundingClientRect();
    const anchor = left + (event.clientX - rect.left) / rect.width * span;
    drag.current = {
      pointerId: event.pointerId,
      kind,
      anchor,
      start,
      end,
      x: event.clientX,
      moved: false
    };
    holdViewport(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (kind === 'seek') update(event);
  }} onPointerMove={update} onPointerUp={event => {
    if (drag.current?.pointerId === event.pointerId && drag.current.kind === 'loop' && !drag.current.moved) seek(drag.current.anchor);
  }} onLostPointerCapture={event => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    holdViewport(false);
  }}>
    <canvas ref={canvas} aria-hidden="true" />
    <div className="selection" aria-hidden="true" style={{
      left: percent(start) + '%',
      width: percent(end) - percent(start) + '%'
    }} />
    <div className="wave-grid" aria-hidden="true">
      {ticks.map(time => <span key={time} style={{ left: percent(time) + '%' }} />)}
    </div>
    {position >= left && position <= right && <div className="playhead" style={{
      left: Math.min(99.8, percent(position)) + '%'
    }} />}
    {['A', 'B'].map(marker => {
      const time = marker === 'A' ? start : end;
      return markerVisible(time) && <button key={marker} className="marker" data-marker={marker} type="button" aria-label={'Drag marker ' + marker + ', ' + formatTime(time)} style={{
        left: width ? (marker === 'A' ? aCenter : bCenter) + 'px' : percent(time) + '%'
      }} onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        setMarker(marker, time + (event.key === 'ArrowLeft' ? -.1 : .1));
      }}><span>{marker}</span><span className="marker-grip" aria-hidden="true" /></button>;
    })}
  </div>
  <div className="timing" aria-hidden="true">
    {ticks.map(time => {
      const x = percent(time);
      return <span className="ruler-tick" key={time} data-time={time} style={{ left: x + '%' }}>
        <span className={x < 9 ? 'align-start' : x > 91 ? 'align-end' : undefined}>{tickLabel(time, interval)}</span>
      </span>;
    })}
  </div></>;
}
