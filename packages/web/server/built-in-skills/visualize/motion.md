# Motion and playback

Use motion when the reader needs to see how speed, timing or order changes the outcome. For a sequence they can compare at their own pace, use the tabs in [technical-illustrations.md](technical-illustrations.md). For a value they can set directly, use a range as in [interactive.md](interactive.md).

## Compare coasting and braking

Both objects start at 4 m/s. One coasts at constant speed. The other slows by 1 m/s each second and stops after 4 seconds. The same elapsed time drives both marks and both readings. The distance scales stay fixed when playback pauses.

```html
<p>Both start at 4 m/s. Braking cuts speed by 1 m/s each second.</p>
<svg viewBox="0 0 300 92" width="100%" style="max-width:480px;display:block"
     role="img" aria-label="Distance traveled on the same scale from 0 to 16 meters">
  <g stroke="currentColor" opacity="0.35"><path d="M72 20H288 M72 56H288"/></g>
  <g fill="currentColor" font-size="14">
    <text x="2" y="25">Coast</text><text x="2" y="61">Brake</text>
    <text x="72" y="81" text-anchor="middle">0</text><text x="295" y="81" text-anchor="end">16 m</text>
  </g>
  <circle id="coast" cx="72" cy="20" r="6" fill="var(--viz-series-1)"/>
  <rect id="brake" x="66" y="50" width="12" height="12" fill="var(--viz-series-2)"/>
</svg>
<p id="reading" style="font-variant-numeric:tabular-nums">0.0 s · Coast 0.0 m · Brake 0.0 m</p>
<div class="viz-controls">
  <button type="button" id="play" style="min-width:7em;min-height:44px">Play</button>
  <button type="button" id="reset" style="min-height:44px">Reset</button>
</div>
<script type="module">
  const byId = id => document.getElementById(id);
  const play = byId('play');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let time = 0, frame = null, start = 0;
  function draw(t) {
    time = Math.min(4, Math.max(0, t));
    const coast = 4 * time, brake = coast - time * time / 2;
    byId('coast').setAttribute('cx', 72 + 13.5 * coast);
    byId('brake').setAttribute('x', 66 + 13.5 * brake);
    byId('reading').textContent = `${time.toFixed(1)} s · Coast ${coast.toFixed(1)} m · Brake ${brake.toFixed(1)} m`;
    play.disabled = time === 4;
  }
  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    play.textContent = reduce.matches ? 'Step 1 s' : 'Play';
  }
  function tick(now) {
    draw((now - start) / 1000);
    if (time === 4) pause();
    else frame = requestAnimationFrame(tick);
  }
  play.addEventListener('click', () => {
    if (frame !== null) return pause();
    if (reduce.matches) return draw(time + 1);
    start = performance.now() - time * 1000;
    play.textContent = 'Pause';
    frame = requestAnimationFrame(tick);
  });
  byId('reset').addEventListener('click', () => { pause(); draw(0); });
  reduce.addEventListener('change', pause);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('pagehide', pause);
  pause();
  draw(0);
</script>
```

## Playback checks

- Start paused with labels and a readable result. For a short transition, animate only the changing part with CSS and turn off the transition under `@media (prefers-reduced-motion: reduce)`.
- For continuous motion use one `requestAnimationFrame` loop. Derive position from elapsed time so refresh rate cannot change the result. Pause before resetting or switching cases. Keep per-frame values out of widget storage and live announcements.
- Pause halfway, resume and reset during playback. The marks must stay still while paused and return to zero on reset. With reduced motion enabled, 2 presses of Step 1 s show 8 m and 6 m. At 4 seconds both modes end at 16 m and 8 m.
