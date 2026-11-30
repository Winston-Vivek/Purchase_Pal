<script setup lang="ts">
import { Loader2 } from '@lucide/vue';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { RouterView, useRouter } from 'vue-router';

/**
 * F-05. The first protected page waits for /auth/me, and on a sleeping
 * free-tier host that took ~30 s with nothing on screen. Until the first
 * navigation finishes, show that something is happening, and after a few
 * seconds say why it is slow.
 */
const SLOW_AFTER_MS = 4000;

const router = useRouter();
const ready = ref(false);
const slow = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

onMounted(() => {
  timer = setTimeout(() => (slow.value = true), SLOW_AFTER_MS);
  void router.isReady().then(() => {
    ready.value = true;
    clearTimeout(timer);
  });
});

onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <RouterView v-if="ready" />
  <main v-else class="flex min-h-screen items-center justify-center bg-bg px-4">
    <div
      role="status"
      aria-live="polite"
      class="flex max-w-sm flex-col items-center gap-3 text-center"
    >
      <Loader2
        :size="28"
        aria-hidden="true"
        class="animate-spin text-primary motion-reduce:animate-none"
      />
      <p class="font-semibold text-fg">Loading Purchase Tracker…</p>
      <p v-if="slow" class="text-sm text-muted-fg">
        The server is waking up. On a first visit this can take up to a minute.
      </p>
    </div>
  </main>
</template>
