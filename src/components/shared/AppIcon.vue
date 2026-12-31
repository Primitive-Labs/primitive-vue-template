<script setup lang="ts">
/**
 * The app's icon, at the size and shape its class gives: the picture at
 * `iconUrl` in app.toml; without one, or until it has loaded, the first letter
 * of the app's name on `brandColor`; with neither, the slot.
 *
 * To always show a picture of your own, put it in place of this component.
 */
import { config } from "@/config/envConfig";
import {
  brandColorOf,
  iconUrlOf,
  initialOf,
  letterOn,
} from "@/lib/appBranding";
import { useUserStore } from "@/stores/userStore";
import { computed, ref, watch } from "vue";

defineOptions({ inheritAttrs: false });

const user = useUserStore();
const iconUrl = computed(() => iconUrlOf(user.authConfig?.iconUrl));
const brandColor = computed(() => brandColorOf(user.authConfig?.brandColor));

const loaded = ref(false);
watch(iconUrl, () => (loaded.value = false));
</script>

<template>
  <img
    v-if="iconUrl"
    v-show="loaded"
    :key="iconUrl"
    v-bind="$attrs"
    :src="iconUrl"
    alt="App Icon"
    referrerpolicy="no-referrer"
    class="shrink-0 object-cover"
    @load="loaded = true"
  />
  <template v-if="!loaded">
    <span
      v-if="brandColor"
      v-bind="$attrs"
      role="img"
      aria-label="App Icon"
      class="grid shrink-0 place-items-center leading-none font-semibold"
      :style="{ background: brandColor, color: letterOn(brandColor) }"
      >{{ initialOf(config.appName) }}</span
    >
    <slot v-else />
  </template>
</template>
