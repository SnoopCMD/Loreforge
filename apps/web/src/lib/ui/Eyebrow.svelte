<script lang="ts">
  // Sur-titre de section : trait d'accent + condensée grasse (« | Selected Work »).
  let { text, tone = "accent" }: { text: string; tone?: "accent" | "live" | "dim" } = $props();
</script>

<p class="eyebrow {tone}">{text}</p>

<style>
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-2);
    font-family: var(--lf-font-label);
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.01em;
    line-height: 1.1;
    color: var(--lf-text);
  }
  .eyebrow::before {
    content: "";
    width: 3px;
    height: 1.05em;
    border-radius: 1px;
    background: var(--lf-accent);
  }
  .live::before {
    background: var(--lf-live);
  }
  .dim::before {
    background: var(--lf-border-strong);
  }
</style>
