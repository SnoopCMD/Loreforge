<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";

  interface Props extends HTMLButtonAttributes {
    variant?: "primary" | "secondary" | "ghost" | "danger";
    size?: "sm" | "md" | "lg";
    /** Rendu en lien (<a>) quand fourni. */
    href?: string;
    /** Attente (l'IA travaille) : animation dans le bouton, désactivé. */
    loading?: boolean;
    children: Snippet;
  }

  let { variant = "primary", size = "md", href, loading = false, children, ...rest }: Props = $props();
</script>

{#if href}
  <a class="btn {variant} {size}" {href}>{@render children()}</a>
{:else}
  <button class="btn {variant} {size}" class:loading {...rest} disabled={loading || rest.disabled} aria-busy={loading || undefined}>
    {#if loading}<span class="spin" aria-hidden="true"></span>{/if}
    {@render children()}
  </button>
{/if}

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--lf-space-2);
    border: 1px solid transparent;
    border-radius: var(--lf-radius-sm);
    font-family: var(--lf-font-label);
    font-weight: 600;
    letter-spacing: 0.02em;
    line-height: 1;
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background var(--lf-dur-fast) var(--lf-ease),
      border-color var(--lf-dur-fast) var(--lf-ease),
      color var(--lf-dur-fast) var(--lf-ease),
      transform var(--lf-dur-fast) var(--lf-ease),
      box-shadow var(--lf-dur-fast) var(--lf-ease);
  }
  .spin {
    width: 0.95em;
    height: 0.95em;
    flex: none;
    border-radius: 50%;
    border: 2px solid currentColor;
    border-right-color: transparent;
    animation: spin 0.8s linear infinite;
  }
  .loading {
    cursor: progress;
  }
  .loading :global(svg) {
    display: none;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation-duration: 2.4s;
    }
  }
  .btn:active:not(:disabled) {
    transform: translateY(1px) scale(0.99);
  }
  .sm {
    height: 2rem;
    padding: 0 0.8rem;
    font-size: 0.95rem;
  }
  .md {
    height: 2.5rem;
    padding: 0 1.1rem;
    font-size: 1.05rem;
  }
  .lg {
    height: 3.1rem;
    padding: 0 1.5rem;
    font-size: 1.2rem;
  }
  .primary {
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    box-shadow: var(--lf-shadow-sm);
  }
  .primary:hover:not(:disabled) {
    background: var(--lf-accent-strong);
  }
  .secondary {
    background: var(--lf-surface-raised);
    border-color: var(--lf-border);
    color: var(--lf-text);
    box-shadow: var(--lf-shadow-sm);
  }
  .secondary:hover:not(:disabled) {
    border-color: var(--lf-border-strong);
  }
  .ghost {
    background: transparent;
    color: var(--lf-text-dim);
  }
  .ghost:hover:not(:disabled) {
    background: var(--lf-surface-sunken);
    color: var(--lf-text);
  }
  .danger {
    background: transparent;
    border-color: color-mix(in oklab, var(--lf-danger), transparent 60%);
    color: var(--lf-danger);
  }
  .danger:hover:not(:disabled) {
    background: color-mix(in oklab, var(--lf-danger), transparent 90%);
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
