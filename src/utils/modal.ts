export function isComfyTVModalOpen(): boolean {
  return document.querySelector('dialog.comfytv-modal[open], [data-comfytv-modal][data-state="open"]') !== null
}
