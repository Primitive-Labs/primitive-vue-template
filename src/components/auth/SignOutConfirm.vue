<script setup lang="ts">
/**
 * Asks before a sign-out loses edits the server does not have.
 *
 * Signing out removes the member's data from this device. The parent asks
 * only when `signOutQuestion` has something to ask.
 *
 * @event confirm Emitted when the member signs out anyway.
 * @event cancel Emitted when the member stays signed in.
 */
import DeleteConfirmationDialog from "@/components/shared/DeleteConfirmationDialog.vue";
import { signOutQuestion } from "@/lib/unsentEdits";
import { computed } from "vue";

interface Props {
  /** Whether the dialog is open. */
  isOpen: boolean;
  /** How many edits are unsent, or null when they could not be counted. */
  unsentEdits: number | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: "confirm"): void;
  (e: "cancel"): void;
}>();

const question = computed(() => signOutQuestion(props.unsentEdits) ?? "");

const warning = computed(() =>
  props.unsentEdits === null
    ? "Signing out removes your data from this device, including any unsent edits."
    : "Signing out removes your data from this device, and these edits are lost. To keep them, stay signed in until the app is online."
);
</script>

<template>
  <DeleteConfirmationDialog
    :is-open="isOpen"
    title="Sign out?"
    :question="question"
    :warning="warning"
    confirm-label="Sign out"
    @confirm="emit('confirm')"
    @cancel="emit('cancel')"
  />
</template>
