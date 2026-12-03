<template>
  <div class="v2-four-view" role="group" :aria-label="t('fourView.title')">
    <div v-for="role in DISPLAY_ORDER" :key="role" class="v2-four-view__cell ctv-hover-host" :data-view="role">
      <img v-if="urls[role]" :src="fileUrl(urls[role]!)" :alt="t(`fourView.${role}`)" draggable="false" />
      <div v-else class="v2-four-view__empty" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2">
          <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />
        </svg>
      </div>
      <span class="v2-four-view__label">{{ t(`fourView.${role}`) }}</span>
      <div v-if="urls[role]" class="v2-four-view__actions" @pointerdown.stop>
        <ViewFullButton :url="fileUrl(urls[role]!)" :label="t(`fourView.${role}`)" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ViewFullButton from '@/components/ViewFullButton.vue'
import { fourViewUrls } from '@/composables/stages/fourView'
import { app } from '@/lib/comfyApp'

const props = defineProps<{ payload: string | null }>()
const { t } = useI18n()
const DISPLAY_ORDER = ['front', 'right', 'left', 'back'] as const
const urls = computed(() => fourViewUrls(props.payload))
function fileUrl(url: string): string {
  return (app as { api?: { fileURL?: (path: string) => string } }).api?.fileURL?.(url) ?? url
}
</script>

<style scoped>
.v2-four-view { position:absolute; inset:0; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); grid-template-rows:repeat(2,minmax(0,1fr)); overflow:hidden; border-radius:inherit; }
.v2-four-view__cell { position:relative; min-width:0; min-height:0; background:var(--v2-slab-bg,#17171b); }
.v2-four-view__cell:nth-child(odd) { border-right:1px dashed var(--v2-chip-border,#45454d); }
.v2-four-view__cell:nth-child(-n+2) { border-bottom:1px dashed var(--v2-chip-border,#45454d); }
.v2-four-view__cell img { display:block; width:100%; height:100%; object-fit:contain; }
.v2-four-view__empty { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:var(--v2-text-muted,#71717a); }
.v2-four-view__empty svg { width:27px; height:27px; margin-bottom:24px; opacity:.65; }
.v2-four-view__label { position:absolute; left:8px; bottom:8px; padding:3px 7px; border-radius:6px; background:var(--v2-card-bg,#202024); color:var(--v2-text-mid,#a1a1aa); font:500 11px/1.4 system-ui,sans-serif; pointer-events:none; }
.v2-four-view__empty + .v2-four-view__label { left:50%; top:calc(50% + 12px); bottom:auto; transform:translateX(-50%); background:transparent; white-space:nowrap; }
.v2-four-view__actions { position:absolute; top:8px; right:8px; }
.v2-four-view__actions :deep([role='button']) { position:static; display:flex; align-items:center; justify-content:center; box-sizing:border-box; width:24px; height:24px; }
</style>
