<script lang="ts" module>
  // Couverture générée pour un univers sans image : courbes de niveau
  // (une carte topographique abstraite), déterministes à partir d'un id.
  // Neutre de genre : ça évoque un territoire, pas une époque.

  const INKS = ["#b4472c", "#2d6a6c", "#b98a2e", "#3d4f7c", "#6b7a3a", "#8a3f5c"];

  function seeded(seed: string): () => number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return () => {
      h += 0x6d2b79f5;
      let t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Contour fermé lissé autour d'un centre, rayon perturbé. */
  function contour(cx: number, cy: number, r: number, wobble: number[], phase: number): string {
    const n = wobble.length;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + phase;
      const rr = r * (1 + wobble[i]);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.78]);
    }
    let d = "";
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      if (i === 0) d += `M${p1[0].toFixed(1)},${p1[1].toFixed(1)}`;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return d + "Z";
  }

  export function coverFor(seed: string) {
    const rnd = seeded(seed);
    const ink = INKS[Math.floor(rnd() * INKS.length)];
    const peaks = 1 + Math.floor(rnd() * 2);
    const paths: Array<{ d: string; o: number }> = [];
    for (let p = 0; p < peaks; p++) {
      const cx = 60 + rnd() * 280;
      const cy = 40 + rnd() * 170;
      const wobble = Array.from({ length: 9 }, () => (rnd() - 0.5) * 0.35);
      const phase = rnd() * Math.PI;
      const rings = 7 + Math.floor(rnd() * 5);
      for (let i = 1; i <= rings; i++) {
        paths.push({ d: contour(cx, cy, i * (14 + rnd() * 4), wobble, phase + i * 0.05), o: 1 - i / (rings + 2) });
      }
    }
    return { ink, paths };
  }
</script>

<script lang="ts">
  // tone "ink" : fond d'encre, courbes claires teintées (zones sombres).
  let { seed, tone = "paper" }: { seed: string; tone?: "paper" | "ink" } = $props();
  const art = $derived(coverFor(seed));
</script>

<svg class="cover" viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  {#if tone === "ink"}
    <rect width="400" height="250" style="fill: color-mix(in oklab, {art.ink}, var(--lf-ink) 86%)" />
    {#each art.paths as p, i (i)}
      <path d={p.d} fill="none" style="stroke: color-mix(in oklab, {art.ink}, var(--lf-on-ink) 45%)" stroke-width="1.1" opacity={0.14 + p.o * 0.5} />
    {/each}
  {:else}
    <rect width="400" height="250" style="fill: color-mix(in oklab, {art.ink}, var(--lf-surface) 86%)" />
    {#each art.paths as p, i (i)}
      <path d={p.d} fill="none" stroke={art.ink} stroke-width="1.1" opacity={0.2 + p.o * 0.55} />
    {/each}
  {/if}
</svg>

<style>
  .cover {
    width: 100%;
    height: 100%;
  }
</style>
