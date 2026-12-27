// iPhones save files through the share sheet. Elsewhere it's a download.
export async function saveFile(name, text) {
  const file = new File([text], name, { type: 'text/csv' })
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (error) {
      if (error.name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(file)
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
