import ImageCutStage from '@/v2/ImageCutStage.vue'
import { V2_SHELLS } from '@/v2/registry'
import { makeEditorShell } from '@/v2/transformV2'

const ICON_CROP = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 2.5V16a2 2 0 002 2h13.5M2.5 6H16a2 2 0 012 2v13.5"/></svg>`

V2_SHELLS['ComfyTV.CropStage'] = makeEditorShell({
  component: ImageCutStage,
  titleKey: 'imageCut.title',
  icon: ICON_CROP,
  minH: 325,
})
