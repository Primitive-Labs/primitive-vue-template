<script setup lang="ts">
import DeviceUnlock from "@/components/auth/DeviceUnlock.vue";
import AppUpdateBanner from "@/components/shared/AppUpdateBanner.vue";
import AppUpdateGate from "@/components/shared/AppUpdateGate.vue";
import { useUserStore } from "@/stores/userStore";
import { watch } from "vue";
import { RouterView, useRouter } from "vue-router";

const userStore = useUserStore();
const router = useRouter();

// Handle sign-out events by redirecting to login: when a session ends (the
// server rejected it, or a sign-out in another tab), and for a sign-out here
// once the member's data is off the device
watch(
  () => userStore.isAuthenticated,
  (isAuth, wasAuth) => {
    if (wasAuth && !isAuth) {
      // A watcher cannot await; a failed redirect surfaces as an unhandled
      // rejection, which is the loud failure wanted here.
      void router.push({ name: "login" });
    }
  }
);
</script>

<template>
  <!-- An offline launch waiting for the device check: nothing of the app is
       in the page until it passes or the connection returns. -->
  <DeviceUnlock v-if="userStore.deviceLocked && userStore.isAuthenticated" />
  <RouterView v-else />
  <AppUpdateBanner />
  <AppUpdateGate />
</template>
