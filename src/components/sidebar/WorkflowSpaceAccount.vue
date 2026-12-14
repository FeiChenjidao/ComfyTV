<template>
  <div class="ctv:flex ctv:flex-col ctv:gap-2 ctv:p-2 ctv:text-xs" @keydown.stop>
    <p class="ctv:m-0 ctv:text-muted-foreground">{{ t('desc') }}</p>
    <a v-if="spaceUrl" :href="spaceUrl" target="_blank" rel="noopener noreferrer" class="ctv:text-primary-background">{{ t('open') }}</a>
    <div v-if="session?.authenticated" data-testid="workflow-publisher-email">{{ t('publisher', { email: session.email || session.display_name }) }}</div>
    <div v-else-if="session?.detected_email">{{ session.detected_email }}</div>
    <p v-else-if="!busy && !error && (!session?.error_code || session.error_code === 'comfy_login_required')" class="ctv:m-0 ctv:text-muted-foreground">{{ t('signInHint') }}</p>
    <div class="ctv:flex ctv:gap-2">
      <button type="button" :class="buttonClass" :disabled="busy" @click="refresh">{{ busy ? t('working') : t('refresh') }}</button>
      <button type="button" :class="buttonClass" @click="emit('cancel')">{{ t('close') }}</button>
    </div>
    <p v-if="error" role="alert" class="ctv:m-0 ctv:text-destructive-background ctv:whitespace-pre-wrap">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { fetchWorkflowSpaceSession, type WorkflowSpaceSession } from '@/api'

const emit = defineEmits<{ authenticated: []; changed: []; cancel: [] }>()
const { t } = useI18n({ useScope: 'local', messages: {
  zh: { desc: '自动使用当前 ComfyUI 登录邮箱发布，无需单独注册或设置密码。', open: '打开内网工作流空间 ↗', publisher: '发布邮箱：{email}', signInHint: '请先在 ComfyUI 右上角登录账号，再刷新登录信息。', close: '关闭', working: '正在读取 ComfyUI 登录信息…', refresh: '刷新登录信息' },
  en: { desc: 'Publish using your current ComfyUI login email. No separate registration or password is needed.', open: 'Open the intranet workflow space ↗', publisher: 'Publisher: {email}', signInHint: 'Sign in using the ComfyUI account menu, then refresh your login information.', close: 'Close', working: 'Reading ComfyUI login…', refresh: 'Refresh login information' },
} })
const session = ref<WorkflowSpaceSession | null>(null)
const busy = ref(false), error = ref('')
const buttonClass = 'ctv:rounded ctv:border ctv:border-border-subtle ctv:px-2 ctv:py-1 ctv:text-xs ctv:cursor-pointer ctv:disabled:opacity-50'
const spaceUrl = computed(() => {
  try { const url = new URL(session.value?.server_url || ''); return ['http:', 'https:'].includes(url.protocol) ? url.origin + '/workflows' : '' } catch { return '' }
})
async function refresh() {
  if (busy.value) return
  busy.value = true; error.value = ''
  try {
    session.value = await fetchWorkflowSpaceSession()
    error.value = session.value.error || ''
    emit('changed')
    if (session.value.authenticated) emit('authenticated')
  } catch (cause) { session.value = null; error.value = String(cause) }
  finally { busy.value = false }
}
onMounted(refresh)
</script>
