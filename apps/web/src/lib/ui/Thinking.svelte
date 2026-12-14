<script lang="ts">
  // Attente animée (l'IA lit, écrit, réfléchit) : trois points qui battent et
  // un reflet qui passe sur le texte. Respecte prefers-reduced-motion.
  let { text, size = "md" }: { text: string; size?: "sm" | "md" } = $props();
</script>

<p class="thinking {size}" role="status" aria-live="polite">
  <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
  <span class="text">{text}</span>
</p>

<style>
  .thinking {
    display: inline-flex;
    align-items: center;
    gap: 0.6em;
    margin: 0;
    color: var(--lf-text-dim);
  }
  .md {
    font-size: var(--lf-text-sm);
  }
  .sm {
    font-size: var(--lf-text-xs);
  }
  .dots {
    display: inline-flex;
    gap: 0.25em;
  }
  .dots i {
    width: 0.45em;
    height: 0.45em;
    border-radius: 50%;
    background: var(--lf-accent);
    animation: beat 1.1s ease-in-out infinite;
  }
  .dots i:nth-child(2) {
    animation-delay: 0.15s;
  }
  .dots i:nth-child(3) {
    animation-delay: 0.3s;
  }
  .text {
    background: linear-gradient(90deg, currentColor 0%, currentColor 40%, var(--lf-text) 50%, currentColor 60%, currentColor 100%);
    background-size: 250% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
    animation: sheen 2.4s linear infinite;
  }
  @keyframes beat {
    0%,
    80%,
    100% {
      transform: scale(0.55);
      opacity: 0.35;
    }
    40% {
      transform: scale(1);
      opacity: 1;
    }
  }
  @keyframes sheen {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -150% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dots i,
    .text {
      animation: none;
    }
    .dots i {
      opacity: 0.7;
    }
  }
</style>
