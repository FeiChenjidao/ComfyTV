export interface UploadOptions {
  subfolder: string
  type?: 'input' | 'temp' | 'output'
  filename?: string
  filenamePrefix?: string
}

export interface UploadResult {
  name: string
  subfolder: string
  type: 'input' | 'temp' | 'output'
  url: string
}

export const uploadedImages = new Map<string, string>()
let failUpload = false
export function failNextUpload() { failUpload = true }

export async function uploadCanvas(canvas: HTMLCanvasElement, _opts: UploadOptions): Promise<string> {
  return canvas.toDataURL('image/png')
}

export async function uploadBlobNamed(blob: Blob, opts: UploadOptions): Promise<UploadResult> {
  if (failUpload) {
    failUpload = false
    throw new Error('Upload failed in test')
  }
  const name = opts.filename ?? 'stub.png'
  const url = URL.createObjectURL(blob)
  const key = `${opts.subfolder}/${name}`
  uploadedImages.set(key, url)
  if (opts.subfolder === 'comfytv/painter') {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    sessionStorage.setItem(key, data)
  }
  return {
    name,
    subfolder: opts.subfolder,
    type: opts.type ?? 'input',
    url,
  }
}

export async function uploadBlob(blob: Blob, opts: UploadOptions): Promise<string> {
  return (await uploadBlobNamed(blob, opts)).url
}
