export function saveBlob(data: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 500)
}

export function saveJson(data: unknown, name: string) {
  saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name + '.json')
}

export async function readJson(file: File, max = 1_900_000) {
  if (file.size > max) throw new Error('文件过大，请分批处理')
  try { return JSON.parse(await file.text()) as unknown }
  catch { throw new Error('文件格式不正确，请上传 JSON 文件') }
}
