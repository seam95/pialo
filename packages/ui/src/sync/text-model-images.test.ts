import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { piClient } from "@/lib/pi/client"
import { useConfigStore } from "@/stores/useConfigStore"
import { attachedImagesAsPathNotes, ImageSaveForTextModelError, imagesAsPathNotes, modelCannotReadImages } from "./text-model-images"
import { promptFileInput } from "./session-prompt-parts"

const restores: Array<() => void> = []
afterEach(() => {
  while (restores.length > 0) restores.pop()?.()
})

const noteText = (url: string): string => {
  expect(url.startsWith("data:text/plain;base64,")).toBe(true)
  return new TextDecoder().decode(Uint8Array.from(atob(url.slice("data:text/plain;base64,".length)), (char) => char.charCodeAt(0)))
}

const image = { type: "file" as const, mime: "image/jpeg", url: `data:image/jpeg;base64,${btoa("jpeg-bytes")}`, filename: "browser-annotation-1.jpg" }
const text = { type: "file" as const, mime: "text/plain", url: `data:text/plain;base64,${btoa("notes")}`, filename: "notes.txt" }

describe("images for a model that cannot read them", () => {
  test("an image becomes a note naming the file the host saved, under the same name", async () => {
    const written: Array<{ filename: string; bytes: string }> = []
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => {
      written.push(...files.map(({ filename, bytes }) => ({ filename, bytes: new TextDecoder().decode(bytes) })))
      return files.map(({ filename }) => ({ filename, path: `/tmp/pialo/pialo/abc/${filename}` }))
    })
    restores.push(() => write.mockRestore())

    const [convertedImage, untouched] = await imagesAsPathNotes([image, text], "/repo")

    expect(written).toEqual([{ filename: "browser-annotation-1.jpg", bytes: "jpeg-bytes" }])
    expect(untouched).toBe(text)
    expect(convertedImage.filename).toBe("browser-annotation-1.jpg")
    expect(convertedImage.mime).toBe("text/plain")
    expect(noteText(convertedImage.url)).toContain("/tmp/pialo/pialo/abc/browser-annotation-1.jpg")
  })

  test("an image already on disk names its own path without a copy", async () => {
    const write = spyOn(piClient, "writeHostTempFiles")
    restores.push(() => write.mockRestore())

    const [converted] = await imagesAsPathNotes([{ ...image, url: "file:///Users/me/shots/a%20b.png", mime: "image/png" }], "/repo")

    expect(write).not.toHaveBeenCalled()
    expect(noteText(converted.url)).toContain("/Users/me/shots/a b.png")
  })

  test("immediate and queued sends use the desktop image's original path", async () => {
    const path = "/Users/me/Documents/截图.png"
    const file = new File(["png-bytes"], "截图.png", { type: "image/png" })
    const attachment = {
      id: "1", file, filename: file.name, mimeType: file.type, size: file.size, agentPath: path,
      dataUrl: "data:image/png;base64," + btoa("png-bytes"), source: "local" as const,
    }
    const input = promptFileInput(attachment)
    expect(input.mime).toBe("image/png")
    const [immediate] = await imagesAsPathNotes([input], "/project")
    const [queued] = await attachedImagesAsPathNotes([attachment], "/project")
    for (const part of [immediate, promptFileInput(queued)]) {
      expect(part.mime).toBe("text/plain")
      expect(part.referencePath).toBe(path)
      expect(noteText(part.url)).toContain(path)
    }
    expect(await queued.file.text()).not.toContain("png-bytes")
  })

  test("an image file VS Code attached by path counts as an image", async () => {
    const [converted] = await imagesAsPathNotes([{ ...text, url: "file:///repo/docs/diagram.png", filename: "diagram.png" }], "/repo")

    expect(noteText(converted.url)).toContain("/repo/docs/diagram.png")
  })

  test("two images under one name land in separate files", async () => {
    let folder = 0
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => {
      folder += 1
      return files.map(({ filename }) => ({ filename, path: `/tmp/pialo/${folder}/${filename}` }))
    })
    restores.push(() => write.mockRestore())

    const [first, second] = await imagesAsPathNotes([image, { ...image, url: `data:image/jpeg;base64,${btoa("other")}` }], "/repo")

    expect(noteText(first.url)).toContain("/tmp/pialo/1/browser-annotation-1.jpg")
    expect(noteText(second.url)).toContain("/tmp/pialo/2/browser-annotation-1.jpg")
  })

  test("an image that could not be saved fails the send and names the file", async () => {
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => (
      files.map(({ filename }) => ({ filename, error: new Error("disk full") }))
    ))
    restores.push(() => write.mockRestore())

    const sending = imagesAsPathNotes([image, text], "/repo")

    await expect(sending).rejects.toBeInstanceOf(ImageSaveForTextModelError)
    await expect(sending).rejects.toThrow("Could not save browser-annotation-1.jpg for a model")
  })

  test("only a model that lists its inputs without images counts as text-only", () => {
    const original = useConfigStore.getState().getModelMetadata
    restores.push(() => useConfigStore.setState({ getModelMetadata: original }))
    const inputs = new Map([["text", ["text"]], ["vision", ["text", "image"]]])
    useConfigStore.setState({
      getModelMetadata: (providerId, modelId) => {
        const input = inputs.get(modelId)
        return { id: modelId, providerId, modalities: input ? { input } : undefined }
      },
    })

    expect(modelCannotReadImages("provider", "text")).toBe(true)
    expect(modelCannotReadImages("provider", "vision")).toBe(false)
    expect(modelCannotReadImages("provider", "unknown")).toBe(false)
    expect(modelCannotReadImages(null, "text")).toBe(false)
  })
})
