<script lang="ts">
  import type { RollResult } from "../api";
  import { OUTCOME_LABEL } from "./rules";

  // Une poignée de d6 : les dés roulent, puis se posent. Le dé retenu est mis
  // en avant, les échecs annulés par un 5 ou un 6 sont barrés.
  let { roll, animate = false, compact = false }: { roll: RollResult; animate?: boolean; compact?: boolean } = $props();

  const PIPS: Record<number, number[]> = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
  };
  const good = $derived(roll.outcome === "success" || roll.outcome === "critical_success");
</script>

<div class="roll" class:compact class:animate class:good>
  <div class="dice">
    {#each roll.dice as die, i (i)}
      <span
        class="die"
        class:kept={die.kept}
        class:success={die.success}
        class:cancelled={die.cancelled}
        style="--i: {i}"
        aria-label="{die.value}{die.kept ? ', retenu' : ''}{die.cancelled ? ', annulé' : ''}"
      >
        {#each Array(9) as _, cell (cell)}
          <i class:on={PIPS[die.value]?.includes(cell)}></i>
        {/each}
      </span>
    {/each}
  </div>
  <p class="outcome">
    <strong>{OUTCOME_LABEL[roll.outcome]}</strong>
    {#if !compact}<span>{roll.reason}</span>{/if}
  </p>
</div>

<style>
  .roll {
    display: flex;
    align-items: center;
    gap: var(--lf-space-4);
  }
  .compact {
    gap: var(--lf-space-3);
  }
  .dice {
    display: flex;
    gap: var(--lf-space-2);
  }
  .die {
    --size: 2.6rem;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    width: var(--size);
    height: var(--size);
    padding: 0.42rem;
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border-strong);
    box-shadow: var(--lf-shadow-sm);
    opacity: 0.55;
  }
  .compact .die {
    --size: 1.6rem;
    padding: 0.24rem;
    gap: 1px;
  }
  .die i {
    border-radius: 50%;
  }
  .die i.on {
    background: var(--lf-text);
  }
  .die.success {
    opacity: 0.85;
  }
  .die.kept {
    opacity: 1;
    border-color: var(--lf-live);
    box-shadow: 0 0 0 2px var(--lf-live-soft), var(--lf-shadow-sm);
  }
  .die.cancelled {
    background:
      linear-gradient(to top right, transparent 47%, var(--lf-danger) 48% 52%, transparent 53%),
      var(--lf-surface-sunken);
  }
  .animate .die {
    animation: tumble 1s var(--lf-ease-out) both;
    animation-delay: calc(var(--i) * 90ms);
  }
  @keyframes tumble {
    0% {
      transform: translateY(-40px) rotate(-200deg) scale(0.6);
      opacity: 0;
    }
    60% {
      transform: translateY(4px) rotate(12deg);
      opacity: 1;
    }
    100% {
      transform: none;
    }
  }
  .outcome {
    display: grid;
    gap: 2px;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .outcome strong {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-lg);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--lf-danger);
  }
  .compact .outcome strong {
    font-size: var(--lf-text-sm);
  }
  .good .outcome strong {
    color: var(--lf-live);
  }
  .animate .outcome {
    animation: appear var(--lf-dur-slow) var(--lf-ease) 0.9s both;
  }
  @keyframes appear {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .animate .die,
    .animate .outcome {
      animation: none;
    }
  }
</style>
