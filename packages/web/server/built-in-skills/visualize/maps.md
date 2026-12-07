# Maps

Use when location is the answer: coverage, routes, regions, a distribution across a country.

## Steps

1. **Choose the projection before drawing.** Regions inside one country: an equirectangular or Mercator outline is fine. Anything continent-scale: use an equal-area projection, because Mercator inflates high latitudes and misleads about size.

2. **Draw geometry as inline SVG paths** from a small, simplified outline. Keep the `viewBox` in projection units. A simplified outline that reads at 640 px wide is better than a detailed one that is 2 MB.

3. **Fit the data, not the outline.** Set the `viewBox` to the region that matters, so a city-scale answer does not show an empty ocean.

4. **Encode one variable.** Size or fill, not both. Use the theme series colors for categories and a single color ramp for magnitude. Add a legend.

5. **Label sparsely.** Only the places the answer names, plus enough context to orient. Labels never overlap; move them out along a leader line instead of stacking them.

6. **Add a tooltip per region** with `[data-tooltip]` carrying the region name and its value.

## Checks

- No projection distortion claim you would not defend: state the projection in the caption or the tooltip.
- Every colored region appears in the legend.
- The map has an `aria-label` and a text summary in the reply; the picture is not the only carrier of the answer.
- The outline fits in the fragment budget: the file stays under 1 MB.
