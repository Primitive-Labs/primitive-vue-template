<script setup lang="ts">
/**
 * Logs the current user out, then goes to the sign-in page.
 *
 * Signing out removes the member's data from this device, so it asks first
 * when some edits are not on the server yet, or could not be counted. With
 * nobody signed in it goes straight to the sign-in page and removes nothing.
 */
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { appBaseLogger } from "@/lib/logger";
import { signOutQuestion } from "@/lib/unsentEdits";
import { useUserStore } from "@/stores/userStore";
import SignOutConfirm from "@/components/auth/SignOutConfirm.vue";
import PrimitiveLogoSpinner from "@/components/shared/PrimitiveLogoSpinner.vue";

const user = useUserStore();
const router = useRouter();
const logger = appBaseLogger.forScope("PrimitiveLogout");

const target = router.resolve({ name: "login" }).href;
/** The member this page signs out, read before it asks. */
const startedAs = ref<string | null>(null);
const unsentEdits = ref<number | null>(0);
const isAsking = ref(false);

async function signOut(): Promise<void> {
  const flowLogger = logger.forScope("signOut");
  isAsking.value = false;
  flowLogger.debug("Starting logout", { continueUrl: target });
  try {
    await user.logout(target, { startedAs: startedAs.value });
    flowLogger.debug("Logout request completed");
    await router.push(target);
  } catch (e) {
    flowLogger.error("Logout error", e);
    try {
      await router.push(target);
    } catch {
      if (typeof window !== "undefined") {
        window.location.href = target;
      }
    }
  }
}

function stay(): void {
  isAsking.value = false;
  // Opened by its address, this page has no page of the app to go back to.
  if (router.options.history.state.back) router.back();
  else void router.replace({ name: "home" });
}

onMounted(async () => {
  startedAs.value = await user.signedInMember();
  if (startedAs.value !== null) {
    unsentEdits.value = await user.unsentEdits();
    if (signOutQuestion(unsentEdits.value) !== null) {
      isAsking.value = true;
      return;
    }
  }
  await signOut();
});
</script>

<template>
  <PrimitiveLogoSpinner />
  <SignOutConfirm
    :is-open="isAsking"
    :unsent-edits="unsentEdits"
    @confirm="signOut"
    @cancel="stay"
  />
</template>
