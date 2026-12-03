<template>
  <div class="ctv:flex ctv:flex-col ctv:gap-3 ctv:min-h-[420px]">
    <div class="ctv:flex ctv:items-center ctv:justify-between ctv:gap-2">
      <p class="ctv:m-0 ctv:text-muted-foreground">{{ $t('storageCleanup.description') }}</p>
      <button :class="btnGhost" :disabled="loading || busy" @click="refresh(true)">
        {{ loading ? $t('storageCleanup.scanning') : $t('storageCleanup.refresh') }}
      </button>
    </div>

    <div v-if="error" class="ctv:p-2 ctv:rounded ctv:bg-destructive-background/15 ctv:text-destructive-background">
      {{ error }}
    </div>
    <div v-if="flash" class="ctv:p-2 ctv:rounded ctv:bg-emerald-500/10 ctv:text-emerald-400">
      {{ flash }}
    </div>

    <div v-if="scan" class="ctv:grid ctv:grid-cols-2 md:ctv:grid-cols-4 ctv:gap-2">
      <div v-for="metric in metrics" :key="metric.label" class="ctv:p-2.5 ctv:rounded ctv:border ctv:border-border-subtle ctv:bg-base-foreground/[0.025]">
        <div class="ctv:text-2xs ctv:text-muted-foreground">{{ metric.label }}</div>
        <div class="ctv:mt-1 ctv:text-base ctv:font-semibold">{{ formatBytes(metric.value) }}</div>
      </div>
    </div>

    <div v-if="loading && !scan" class="ctv:flex-1 ctv:flex ctv:items-center ctv:justify-center ctv:text-muted-foreground">
      {{ $t('storageCleanup.scanning') }}
    </div>

    <div v-if="scan" class="ctv:flex ctv:flex-col ctv:gap-1.5">
      <div v-for="category in scan.categories" :key="category.id" class="ctv:rounded ctv:border ctv:border-border-subtle ctv:overflow-hidden">
        <div class="ctv:flex ctv:items-center ctv:gap-2 ctv:p-2 ctv:bg-base-foreground/[0.02]">
          <button class="ctv:bg-transparent ctv:border-0 ctv:text-muted-foreground ctv:cursor-pointer ctv:w-5" @click="toggleCategory(category)">
            {{ expanded === category.id ? '▾' : '▸' }}
          </button>
          <div class="ctv:flex-1 ctv:min-w-0">
            <div class="ctv:flex ctv:items-center ctv:gap-2">
              <span class="ctv:font-medium">{{ categoryLabel(category.id) }}</span>
              <span v-if="category.auto_eligible" class="ctv:text-[10px] ctv:px-1.5 ctv:rounded-full ctv:bg-primary-background/15 ctv:text-primary-background">
                {{ $t('storageCleanup.autoEligible') }}
              </span>
            </div>
            <div class="ctv:text-2xs ctv:text-muted-foreground ctv:truncate">
              {{ category.files }} {{ $t('storageCleanup.files') }} · {{ formatBytes(category.bytes) }} · {{ categoryDescription(category.id) }}
            </div>
          </div>
          <button
            v-if="category.kind === 'cache' && category.files"
            :class="btnDanger" :disabled="busy" @click="askClean(category, true)"
          >{{ $t('storageCleanup.cleanAll') }}</button>
          <button
            v-else-if="category.kind !== 'trash' && category.files"
            :class="btnDanger" :disabled="busy" @click="askClean(category, true)"
          >{{ $t('storageCleanup.moveAllToTrash') }}</button>
          <button
            v-else-if="category.kind === 'trash' && category.files"
            :class="btnDanger" :disabled="busy" @click="askPurge(true)"
          >{{ $t('storageCleanup.emptyTrash') }}</button>
        </div>

        <div v-if="expanded === category.id" class="ctv:p-2 ctv:flex ctv:flex-col ctv:gap-2">
          <div class="ctv:flex ctv:items-center ctv:gap-2">
            <button :class="btnGhost" :disabled="!category.files" @click="selectLoaded(category.id)">
              {{ $t('storageCleanup.selectLoaded') }}
            </button>
            <button :class="btnGhost" :disabled="!selectedCount(category.id)" @click="clearSelection(category.id)">
              {{ $t('storageCleanup.clearSelection') }}
            </button>
            <span class="ctv:text-2xs ctv:text-muted-foreground">
              {{ $t('storageCleanup.selected', { n: selectedCount(category.id) }) }}
            </span>
            <span class="ctv:flex-1" />
            <button
              v-if="category.kind !== 'trash'" :class="btnDanger"
              :disabled="busy || !selectedCount(category.id)" @click="askClean(category, false)"
            >{{ category.kind === 'cache' ? $t('storageCleanup.cleanSelected') : $t('storageCleanup.moveSelectedToTrash') }}</button>
            <template v-else>
              <button :class="btnGhost" :disabled="busy || !selectedCount('trash')" @click="askRestore">
                {{ $t('storageCleanup.restoreSelected') }}
              </button>
              <button :class="btnDanger" :disabled="busy || !selectedCount('trash')" @click="askPurge(false)">
                {{ $t('storageCleanup.purgeSelected') }}
              </button>
            </template>
          </div>

          <div v-if="itemsLoading[category.id]" class="ctv:py-3 ctv:text-center ctv:text-muted-foreground">
            {{ $t('storageCleanup.loadingItems') }}
          </div>
          <div v-else-if="!(items[category.id]?.length)" class="ctv:py-3 ctv:text-center ctv:text-muted-foreground">
            {{ $t('storageCleanup.empty') }}
          </div>
          <div v-else class="ctv:max-h-[300px] ctv:overflow-auto ctv:border ctv:border-border-subtle ctv:rounded">
            <label
              v-for="item in items[category.id]" :key="item.id"
              class="ctv:flex ctv:items-start ctv:gap-2 ctv:p-2 ctv:border-b ctv:border-border-subtle ctv:last:border-b-0 ctv:cursor-pointer ctv:hover:bg-base-foreground/[0.03]"
            >
              <input type="checkbox" class="ctv:mt-0.5" :checked="isSelected(category.id, item.id)" @change="toggleItem(category.id, item.id)">
              <span class="ctv:flex-1 ctv:min-w-0">
                <span class="ctv:block ctv:truncate" :title="`${item.root}/${item.path}`">{{ item.root }}/{{ item.path }}</span>
                <span class="ctv:block ctv:text-2xs ctv:text-muted-foreground">{{ formatDate(item.modified_at) }} · {{ item.reason }}</span>
              </span>
              <span class="ctv:shrink-0 ctv:text-muted-foreground">{{ formatBytes(item.bytes) }}</span>
            </label>
          </div>
          <button
            v-if="(items[category.id]?.length ?? 0) < (itemTotals[category.id] ?? 0)"
            :class="btnGhost" :disabled="itemsLoading[category.id]" @click="loadItems(category.id, true)"
          >{{ $t('storageCleanup.loadMore') }}</button>
        </div>
      </div>
    </div>

    <div v-if="confirmation" class="ctv:sticky ctv:bottom-0 ctv:p-3 ctv:rounded ctv:border ctv:border-amber-400/40 ctv:bg-interface-menu-surface ctv:shadow-lg">
      <div class="ctv:font-medium">{{ confirmation.message }}</div>
      <div class="ctv:mt-2 ctv:flex ctv:justify-end ctv:gap-2">
        <button :class="btnGhost" @click="confirmation = null">{{ $t('dialog.cancel') }}</button>
        <button :class="btnDanger" :disabled="busy" @click="runConfirmed">
          {{ busy ? $t('storageCleanup.working') : $t('dialog.confirm') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  cleanupStorage,
  listStorageItems,
  purgeStorageTrash,
  restoreStorageItems,
  scanStorage,
} from '@/api'
import type { StorageCategory, StorageItem, StorageScan } from '@/api/schemas'

const { t, locale } = useI18n()
const scan = ref<StorageScan | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const flash = ref('')
const expanded = ref('')
const items = ref<Record<string, StorageItem[]>>({})
const itemTotals = ref<Record<string, number>>({})
const itemsLoading = ref<Record<string, boolean>>({})
const selected = ref<Record<string, string[]>>({})
const confirmation = ref<{ message: string; run: () => Promise<void> } | null>(null)

const metrics = computed(() => scan.value ? [
  { label: t('storageCleanup.managed'), value: scan.value.managed_bytes },
  { label: t('storageCleanup.reclaimable'), value: scan.value.reclaimable_bytes },
  { label: t('storageCleanup.protected'), value: scan.value.protected_bytes },
  { label: t('storageCleanup.trash'), value: scan.value.trash_bytes },
] : [])

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let n = value / 1024
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n >= 10 ? n.toFixed(1) : n.toFixed(2)} ${units[i]}`
}

function formatDate(value: number): string {
  return new Intl.DateTimeFormat(locale.value.startsWith('zh') ? 'zh-CN' : 'en', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value * 1000))
}

function categoryLabel(id: string): string { return t(`storageCleanup.categories.${id}.label`) }
function categoryDescription(id: string): string { return t(`storageCleanup.categories.${id}.desc`) }

async function refresh(force = false) {
  loading.value = true
  error.value = ''
  try {
    scan.value = await scanStorage(force)
    items.value = {}
    itemTotals.value = {}
    selected.value = {}
    expanded.value = ''
  } catch (e) {
    error.value = message(e)
  } finally {
    loading.value = false
  }
}

async function loadItems(category: string, append = false) {
  if (!scan.value || itemsLoading.value[category]) return
  itemsLoading.value = { ...itemsLoading.value, [category]: true }
  try {
    const offset = append ? (items.value[category]?.length ?? 0) : 0
    const result = await listStorageItems(scan.value.scan_id, category, offset, 100)
    items.value = {
      ...items.value,
      [category]: append ? [...(items.value[category] ?? []), ...result.items] : result.items,
    }
    itemTotals.value = { ...itemTotals.value, [category]: result.total }
  } catch (e) {
    error.value = message(e)
  } finally {
    itemsLoading.value = { ...itemsLoading.value, [category]: false }
  }
}

function toggleCategory(category: StorageCategory) {
  expanded.value = expanded.value === category.id ? '' : category.id
  if (expanded.value && !items.value[category.id]) void loadItems(category.id)
}

function selection(category: string): string[] { return selected.value[category] ?? [] }
function selectedCount(category: string): number { return selection(category).length }
function isSelected(category: string, id: string): boolean { return selection(category).includes(id) }
function toggleItem(category: string, id: string) {
  const current = selection(category)
  selected.value = {
    ...selected.value,
    [category]: current.includes(id) ? current.filter(x => x !== id) : [...current, id],
  }
}
function selectLoaded(category: string) {
  selected.value = { ...selected.value, [category]: (items.value[category] ?? []).map(x => x.id) }
}
function clearSelection(category: string) { selected.value = { ...selected.value, [category]: [] } }

function setConfirmation(messageText: string, run: () => Promise<void>) {
  confirmation.value = { message: messageText, run }
}

function askClean(category: StorageCategory, all: boolean) {
  const count = all ? category.files : selectedCount(category.id)
  const size = all ? category.bytes : (items.value[category.id] ?? [])
    .filter(x => selection(category.id).includes(x.id)).reduce((n, x) => n + x.bytes, 0)
  setConfirmation(
    t(category.kind === 'cache' ? 'storageCleanup.confirmDelete' : 'storageCleanup.confirmTrash', {
      n: count, size: formatBytes(size),
    }),
    async () => {
      if (!scan.value) return
      const result = await cleanupStorage({
        scan_id: scan.value.scan_id,
        category: category.id,
        ...(all ? { all: true } : { item_ids: selection(category.id) }),
      })
      flash.value = t('storageCleanup.cleaned', { n: result.removed, size: formatBytes(result.freed_bytes) })
    },
  )
}

function askRestore() {
  setConfirmation(t('storageCleanup.confirmRestore', { n: selectedCount('trash') }), async () => {
    if (!scan.value) return
    const result = await restoreStorageItems(scan.value.scan_id, selection('trash'))
    flash.value = t('storageCleanup.restored', { n: result.restored })
  })
}

function askPurge(all: boolean) {
  const category = scan.value?.categories.find(x => x.id === 'trash')
  const count = all ? (category?.files ?? 0) : selectedCount('trash')
  setConfirmation(t('storageCleanup.confirmPurge', { n: count }), async () => {
    if (!scan.value) return
    const result = await purgeStorageTrash({
      scan_id: scan.value.scan_id,
      ...(all ? { all: true } : { item_ids: selection('trash') }),
    })
    flash.value = t('storageCleanup.cleaned', { n: result.removed, size: formatBytes(result.freed_bytes) })
  })
}

async function runConfirmed() {
  const pending = confirmation.value
  if (!pending || busy.value) return
  busy.value = true
  error.value = ''
  confirmation.value = null
  try {
    await pending.run()
    await refresh(true)
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
  }
}

onMounted(() => refresh(false))

const btnGhost = 'ctv:appearance-none ctv:border ctv:border-border-default ctv:cursor-pointer ctv:[font-family:inherit] ' +
  'ctv:h-7 ctv:px-2.5 ctv:rounded-sm ctv:text-xs ctv:bg-secondary-background ctv:text-muted-foreground ' +
  'ctv:hover:bg-secondary-background-hover ctv:disabled:opacity-40 ctv:disabled:cursor-default'
const btnDanger = 'ctv:appearance-none ctv:border-0 ctv:cursor-pointer ctv:[font-family:inherit] ' +
  'ctv:h-7 ctv:px-2.5 ctv:rounded-sm ctv:text-xs ctv:bg-destructive-background ctv:text-white ' +
  'ctv:hover:opacity-90 ctv:disabled:opacity-40 ctv:disabled:cursor-default'
</script>
