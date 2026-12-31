<script setup lang="ts">
/**
 * The lock of an offline launch: shown instead of the app until the member
 * unlocks it with this device's passkey, or the connection returns.
 *
 * It is a screen in the app, not encryption (see `@/lib/deviceUnlock`).
 */
import { Loader2, Lock } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { config } from "@/config/envConfig";
import { useUserStore } from "@/stores/userStore";

const user = useUserStore();
const isAsking = ref(false);
const refused = ref(false);

/** Called by the click itself: a browser asks for a passkey only then. */
async function unlock(): Promise<void> {
  isAsking.value = true;
  refused.value = false;
  try {
    refused.value = !(await user.unlockDevice());
  } finally {
    isAsking.value = false;
  }
}
</script>

<template>
  <main
    data-testid="device-unlock"
    class="flex min-h-screen items-center justify-center bg-background p-6 text-foreground"
  >
    <div class="w-full max-w-xs space-y-6 text-center">
      <div
        class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/10"
      >
        <Lock class="h-8 w-8 text-primary" />
      </div>
      <div class="space-y-2">
        <h1 class="text-2xl font-semibold tracking-tight">
          {{ config.appName }} is locked
        </h1>
        <p class="text-sm text-muted-foreground">
          You're offline. Unlock with your passkey to open the app.
        </p>
      </div>
      <p
        v-if="refused"
        role="alert"
        class="rounded-md bg-destructive/10 p-4 text-sm text-destructive"
      >
        Couldn't confirm it's you. Try again, or connect to the internet to open
        the app.
      </p>
      <Button class="h-12 w-full" :disabled="isAsking" @click="unlock">
        <Loader2 v-if="isAsking" class="mr-2 h-4 w-4 animate-spin" />
        Unlock
      </Button>
    </div>
  </main>
</template>
