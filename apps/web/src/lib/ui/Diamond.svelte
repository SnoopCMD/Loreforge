<script lang="ts">
  // Marqueur losange (nouveauté sur un onglet, objectif de quête).
  let { size = 8, tone = "accent" }: { size?: number; tone?: "accent" | "live" | "danger" } =
    $props();
</script>

<span class="diamond {tone}" style="--size: {size}px" aria-hidden="true"></span>

<style>
  .diamond {
    display: inline-block;
    flex: none;
    width: var(--size);
    height: var(--size);
    border-radius: 1px;
    transform: rotate(45deg);
    background: var(--lf-accent);
  }
  .live { background: var(--lf-live); }
  .danger { background: var(--lf-danger); }
</style>
