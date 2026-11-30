export function isComfyTVModalOpen(): boolean {
  return document.querySelector('dialog.comfytv-modal[open]') !== null
}
