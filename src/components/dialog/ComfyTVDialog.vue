<template>
  <Teleport to="body">
    <dialog
      v-if="store.open"
      ref="dialogElement"
      class="comfytv-modal ctv:rounded-md ctv:overflow-hidden ctv:bg-interface-menu-surface
             ctv:text-base-foreground ctv:border ctv:border-border-default
             ctv:shadow-[0_16px_48px_rgb(0_0_0/0.5)]"
      :style="{ width: store.width }"
      :aria-labelledby="titleId"
      @cancel.prevent="store.close()"
      @pointerdown.stop
      @pointerup.stop
      @mousedown.stop
      @mouseup.stop
      @click.stop.self="store.close()"
      @wheel.stop
      @keydown.stop
    >
      <div class="ctv:flex ctv:max-h-[calc(100dvh-48px)] ctv:flex-col">
        <header
          class="ctv:flex ctv:items-center ctv:justify-between ctv:py-2.5 ctv:px-3.5
                 ctv:bg-base-foreground/[0.03] ctv:border-b ctv:border-border-subtle"
        >
          <h2 :id="titleId" class="ctv:m-0 ctv:text-sm ctv:font-semibold ctv:text-base-foreground">
            {{ store.title }}
          </h2>
          <button
            type="button"
            class="ctv:bg-transparent ctv:border-0 ctv:cursor-pointer ctv:rounded
                   ctv:size-7 ctv:text-[22px] ctv:leading-none
                   ctv:text-muted-foreground
                   ctv:hover:bg-secondary-background-hover ctv:hover:text-base-foreground"
            :aria-label="$t('dialog.close')"
            @click="store.close()"
          ><i class="pi pi-times" /></button>
        </header>
        <div class="ctv:flex-1 ctv:overflow-y-auto ctv:p-3.5 ctv:text-xs">
          <component
            :is="store.component"
            v-if="store.component"
            v-bind="store.props"
          />
        </div>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, useId, watch, watchPostEffect } from 'vue'
import { useDialogStore } from '@/stores/dialogStore'

const store = useDialogStore()
const dialogElement = ref<HTMLDialogElement | null>(null)
const titleId = useId()

watchPostEffect(() => {
  const dialog = dialogElement.value
  if (store.open && dialog && !dialog.open) dialog.showModal()
})

// Close before removal so the browser can restore focus to the previous window.
watch(() => store.open, open => {
  if (!open) dialogElement.value?.close()
}, { flush: 'sync' })
</script>

<style scoped>
.comfytv-modal {
  position: fixed;
  inset: 0;
  margin: auto;
  max-width: calc(100% - 48px);
  max-height: calc(100% - 48px);
  padding: 0;
  /* A lower Reka dialog can set pointer-events: none on body. */
  pointer-events: auto;
}
.comfytv-modal::backdrop {
  background: rgb(0 0 0 / 50%);
}
</style>
