import { useMemo } from "react"
import { buildPreviewDocument } from "./previewDoc"

function Preview({ tree }) {
  const srcDoc = useMemo(() => buildPreviewDocument(tree), [tree])

  return (
    <div className="flex h-full w-full flex-col bg-white">

      {/* Preview Header */}
      <div className="flex h-10 shrink-0 items-center justify-between bg-[#111113] px-4">
        <div className="flex items-center gap-2">
          <div className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="text-xs text-zinc-300">Preview</span>
        </div>
      </div>

      {/* Preview Screen */}
      <iframe
        title="Preview"
        srcDoc={srcDoc}
        sandbox="allow-scripts allow-forms allow-modals"
        className="h-full w-full flex-1 border-0"
      />

    </div>
  )
}

export default Preview
