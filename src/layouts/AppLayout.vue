<script setup lang="ts">
/**
 * Main application layout with collapsible sidebar navigation.
 *
 * Auth gate: all child content is gated on `userStore.isAuthenticated`. Components
 * inside this layout can assume `currentUser` is always available. If auth is lost
 * mid-session (e.g. token expiry), or a sign-out starts, children unmount automatically.
 *
 * Features:
 * - Desktop: Collapsible sidebar that can minimize to icons
 * - Mobile: Bottom tab bar navigation
 * - Service worker disconnect banner
 *
 * This layout demonstrates a simple responsive pattern that apps can customize.
 */
import AppSidebar from "@/components/AppSidebar.vue";
import PrimitiveLogoSpinner from "@/components/shared/PrimitiveLogoSpinner.vue";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useMediaQuery } from "@vueuse/core";
import { Home, Key, User } from "@lucide/vue";
import EditProfile from "@/components/auth/EditProfile.vue";
import PasskeyManagement from "@/components/auth/PasskeyManagement.vue";
import PrimitiveMobileTabBar, {
  type TabBarItem,
} from "@/components/shared/PrimitiveMobileTabBar.vue";
import PrimitiveUserTabItem, {
  type UserTabMenuItem,
  type UserTabUserInfo,
} from "@/components/shared/PrimitiveUserTabItem.vue";
import { useUserStore } from "@/stores/userStore";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

const isMobile = useMediaQuery("(max-width: 768px)");

// Bottom tab bar items - customize these for your app
const mobileNavItems: TabBarItem[] = [
  { name: "home", label: "Home", icon: Home, path: "/" },
];

// User store for mobile user menu
const userStore = useUserStore();

const mobileUserInfo = computed<UserTabUserInfo>(() => ({
  name: userStore.currentUser?.name ?? "User",
  email: userStore.currentUser?.email ?? "",
  avatarUrl: userStore.currentUser?.avatarUrl ?? undefined,
}));

const mobileMenuItems = computed<UserTabMenuItem[]>(() => {
  const items: UserTabMenuItem[] = [
    { id: "edit-profile", label: "Edit Profile", icon: User },
  ];
  // Only show passkey management if passkeys are enabled for this app
  if (userStore.authConfig?.hasPasskey) {
    items.push({
      id: "passkey-management",
      label: "Manage Passkeys",
      icon: Key,
    });
  }
  return items;
});

function handleMobileMenuItemClick(itemId: string): void {
  if (itemId === "edit-profile") {
    handleOpenEditProfile();
  } else if (itemId === "passkey-management") {
    handleOpenPasskeyManagement();
  }
}

// Dialog state for desktop sidebar user menu
const editProfileOpen = ref(false);
const passkeyDialogOpen = ref(false);

function handleOpenEditProfile(): void {
  editProfileOpen.value = true;
}

function handleOpenPasskeyManagement(): void {
  passkeyDialogOpen.value = true;
}

// Service worker disconnect detection
const swDisconnected = ref(false);
let removeListener: (() => void) | null = null;

function handleRefresh(): void {
  try {
    window.location.reload();
  } catch {}
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === "Enter" || e.key === " ") handleRefresh();
}

onMounted(() => {
  void userStore.loadAuthConfig();

  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      swDisconnected.value = false;
      return;
    }
    swDisconnected.value = !navigator.serviceWorker.controller;
    const onControllerChange = () => {
      try {
        swDisconnected.value = !navigator.serviceWorker.controller;
      } catch {}
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange
    );
    removeListener = () =>
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange
      );
  } catch {}
});

onBeforeUnmount(() => {
  try {
    if (removeListener) {
      removeListener();
    }
  } catch {}
});
</script>

<template>
  <div class="min-h-screen bg-background text-foreground">
    <!-- Service worker disconnect banner -->
    <div
      v-if="swDisconnected"
      class="fixed top-0 left-0 right-0 z-50 w-full bg-red-600 text-white border-b border-red-700 px-4 py-2 cursor-pointer flex items-center justify-center text-center"
      role="button"
      tabindex="0"
      @click="handleRefresh"
      @keydown="onKeyDown"
    >
      Update required: Click to refresh
    </div>

    <!-- Auth gate: child components only mount when authenticated, guaranteeing
         currentUser is available. If auth is lost mid-session, or a sign-out
         starts, children unmount. -->
    <template v-if="!userStore.isAuthenticated || userStore.isSigningOut">
      <div class="min-h-screen flex items-center justify-center">
        <PrimitiveLogoSpinner />
      </div>
    </template>

    <div v-else :class="{ 'pt-10': swDisconnected }">
      <!-- Desktop: Collapsible sidebar with SidebarProvider -->
      <SidebarProvider v-if="!isMobile">
        <AppSidebar
          :class="{ 'pt-10': swDisconnected }"
          @open-edit-profile="handleOpenEditProfile"
          @open-passkey-management="handleOpenPasskeyManagement"
        />
        <SidebarInset>
          <!-- Main content area -->
          <div class="flex flex-1 flex-col gap-4 p-4">
            <slot>
              <router-view />
            </slot>
          </div>
        </SidebarInset>
      </SidebarProvider>

      <!-- Mobile: Bottom tab bar navigation -->
      <template v-else>
        <!-- Main content area for mobile (with bottom padding for tab bar) -->
        <main class="flex-1 p-4 pb-20">
          <slot>
            <router-view />
          </slot>
        </main>

        <PrimitiveMobileTabBar :items="mobileNavItems">
          <template #trailing>
            <PrimitiveUserTabItem
              :user="mobileUserInfo"
              :is-online="userStore.isOnline"
              :menu-items="mobileMenuItems"
              @menu-item-click="handleMobileMenuItemClick"
            />
          </template>
        </PrimitiveMobileTabBar>
      </template>
    </div>

    <!-- Dialogs rendered outside the navigation sheet to avoid focus trap conflicts -->
    <EditProfile v-model:open="editProfileOpen" />
    <PasskeyManagement v-model:open="passkeyDialogOpen" />
  </div>
</template>
