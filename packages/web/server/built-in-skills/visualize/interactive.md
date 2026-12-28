# Interactive comparisons and calculators

If the user is testing assumptions, let them change the input that drives the decision. Use a range for a bounded quantity and a select for named cases or presets. Show the current value and units beside the control. Recalculate in place so the reader can keep watching the result.

For a process comparison, keep the same scale and positions in both cases. Use `.nav[role="tablist"]` or `.tabs[role="tablist"]` for distinct panels. The cache example in [technical-illustrations.md](technical-illustrations.md) shows how to switch paths with the keyboard. Use [motion.md](motion.md) when elapsed time explains the difference.

## Estimate how long a batch takes

Each worker runs one job at a time. Jobs take 2 seconds each with no startup cost. Changing from 4 to 5 workers for 24 jobs cuts the estimate from 12 to 10 seconds. The last batch still takes 2 seconds even when it is only partly full.

```html
<style>
  .viz-controls :is(select, input, button) { min-height: 44px }
</style>
<p>Each job takes 2 seconds. Workers start together.</p>
<div class="viz-controls">
  <div class="tr-field">
    <label for="jobs">Jobs</label>
    <select id="jobs"><option>24</option><option>48</option></select>
  </div>
  <div class="tr-field">
    <label for="workers">Workers <span id="count" aria-hidden="true">4</span></label>
    <input id="workers" type="range" min="1" max="8" step="1" value="4">
  </div>
  <button type="button" id="reset">Reset</button>
</div>
<div class="viz-grid" aria-live="polite" aria-atomic="true">
  <div class="stat"><span>Batches</span> <strong id="batches">6</strong></div>
  <div class="stat"><span>Finish time</span> <strong id="time">12 s</strong></div>
</div>
<div id="notice" role="status"></div>
<script type="module">
  const byId = id => document.getElementById(id);
  const jobs = byId('jobs'), workers = byId('workers');
  function render() {
    const batches = Math.ceil(Number(jobs.value) / workers.valueAsNumber);
    byId('count').textContent = workers.value;
    byId('batches').textContent = batches;
    byId('time').textContent = `${2 * batches} s`;
  }
  function apply(state) {
    jobs.value = state?.jobs === 48 ? '48' : '24';
    const n = state?.workers;
    workers.value = Number.isInteger(n) && n >= 1 && n <= 8 ? n : 4;
    render();
  }
  let lastState;
  function restore() {
    const state = window.pialo.widgetState;
    if (state !== lastState) apply(state.modelContent);
    lastState = state;
  }
  async function save() {
    render();
    const modelContent = { jobs: Number(jobs.value), workers: workers.valueAsNumber };
    byId('notice').textContent = '';
    try {
      await window.pialo.setWidgetState({ modelContent, privateContent: null });
    } catch {
      byId('notice').textContent = 'Could not save this choice.';
    }
  }
  workers.addEventListener('input', render);
  workers.addEventListener('change', save);
  jobs.addEventListener('change', save);
  byId('reset').addEventListener('click', () => { apply(null); save(); });
  window.addEventListener('pialo:set_globals', restore);
  restore();
</script>
```

## Controls, timing and state

- Use a native single-choice `select` and `input[type="range"]`. The shell styles the slider automatically and adds a themed picker when the browser and frame size allow it. Touch screens keep the native picker. Keep labels and IDs on the native controls.
- Bind `input` for live preview and `change` for a committed choice. Setting `.value` in a script fires neither event, so render after reset or restore.
- Put markup first. Bind once in a module script and render immediately. A classic inline script runs as the browser parses it, before later elements and potentially before shell controls initialize. Wait for `customElements.whenDefined()` before calling methods on a custom element that loads separately.
- The initial host state can arrive after the first render. On `pialo:set_globals`, read `window.pialo.widgetState` again. Skip unchanged state so a theme update cannot interrupt a drag. Validate restored values and render without saving. Writing from this listener triggers it again. Save inputs, derive totals and keep hover and playback state local.
- Let `.viz-controls` wrap or stack at 360 px. Keep each label with its control and each `.stat` label with its value. Allow 44 px touch targets and visible focus. Keep controls in place as numbers change.

## Check the result

Try 48 jobs and 8 workers. Expect 6 batches and 12 seconds. Reset restores 24 jobs and 4 workers. Reopen the saved card in the app to check restoration. A standalone export keeps state only until refresh.
