<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";

  // Champ de formulaire : libellé au-dessus, aide ou erreur en dessous.
  interface Props extends HTMLInputAttributes {
    label: string;
    value?: string;
    hint?: string;
    error?: string | null;
  }

  let { label, value = $bindable(""), hint, error = null, id, ...rest }: Props = $props();
  const uid = $props.id();
  const inputId = $derived(id ?? `f-${uid}`);
</script>

<div class="field" class:invalid={!!error}>
  <label for={inputId}>{label}</label>
  <input id={inputId} bind:value aria-invalid={!!error} {...rest} />
  {#if error}
    <p class="msg error" role="alert">{error}</p>
  {:else if hint}
    <p class="msg">{hint}</p>
  {/if}
</div>

<style>
  .field {
    display: grid;
    gap: var(--lf-space-1);
  }
  label {
    font-size: var(--lf-text-sm);
    font-weight: 500;
  }
  input {
    height: 2.75rem;
    padding: 0 var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    font-size: 16px; /* évite le zoom iOS */
    transition:
      border-color var(--lf-dur-fast) var(--lf-ease),
      box-shadow var(--lf-dur-fast) var(--lf-ease);
  }
  input::placeholder {
    color: var(--lf-text-faint);
  }
  input:focus {
    outline: none;
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 3px var(--lf-accent-soft);
  }
  .invalid input {
    border-color: var(--lf-danger);
  }
  .msg {
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
  }
  .error {
    color: var(--lf-danger);
  }
</style>
