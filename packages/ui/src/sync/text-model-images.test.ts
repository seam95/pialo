import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { piClient } from "@/lib/pi/client"
import { useConfigStore } from "@/stores/useConfigStore"
import { useUIStore } from "@/stores/useUIStore"
import { attachedFilesForModel, attachedImagesAsPathNotes, filesForModel, ImageSaveForTextModelError, imagesAsPathNotes, modelCannotReadImages, type FilePart } from "./text-model-images"
import { PATH_NOTE_MEDIA_TYPE } from "./attachment-files"
import { promptFileInput } from "./session-prompt-parts"

const restores: Array<() => void> = []
afterEach(() => {
  while (restores.length > 0) restores.pop()?.()
})

const noteText = (url: string): string => {
  const prefix = `data:${PATH_NOTE_MEDIA_TYPE};base64,`
  expect(url.startsWith(prefix)).toBe(true)
  return new TextDecoder().decode(Uint8Array.from(atob(url.slice(prefix.length)), (char) => char.charCodeAt(0)))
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

  test("PDF, audio, video, and non-deliverable images become host-saved path notes for Pi", async () => {
    const original = useConfigStore.getState().getModelMetadata
    restores.push(() => useConfigStore.setState({ getModelMetadata: original }))
    useConfigStore.setState({
      getModelMetadata: (providerId, modelId) => ({
        id: modelId,
        providerId,
        modalities: { input: ["text", "image"] },
      }),
    })
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => (
      files.map(({ filename }) => ({ filename, path: `/tmp/pialo/test/${filename}` }))
    ))
    restores.push(() => write.mockRestore())

    const model = { providerID: "provider", modelID: "vision" }
    const pdf: FilePart = { mime: "application/pdf", url: `data:application/pdf;base64,${btoa("%PDF")}`, filename: "manual.pdf" }
    const audio: FilePart = { mime: "audio/wav", url: `data:audio/wav;base64,${btoa("RIFF")}`, filename: "beeps.wav" }
    const video: FilePart = { mime: "video/mp4", url: `data:video/mp4;base64,${btoa("ftyp")}`, filename: "clip.mp4" }
    const avif: FilePart = { mime: "image/avif", url: `data:image/avif;base64,${btoa("avif")}`, filename: "photo.avif" }
    const png: FilePart = { mime: "image/png", url: `data:image/png;base64,${btoa("png")}`, filename: "shot.png" }

    const sent = await filesForModel(model, [pdf, audio, video, avif, png], "/repo")
    expect(write).toHaveBeenCalledTimes(4)
    for (const [index, name] of [[0, "manual.pdf"], [1, "beeps.wav"], [2, "clip.mp4"], [3, "photo.avif"]] as const) {
      expect(sent[index].mime).toBe("text/plain")
      expect(sent[index].referencePath).toBe(`/tmp/pialo/test/${name}`)
      expect(noteText(sent[index].url)).toContain(`[${name}](/tmp/pialo/test/${name})`)
    }
    expect(sent[4]).toBe(png)

    const queued = await attachedFilesForModel(model, [{
      id: "a1",
      file: new File(["RIFF"], "beeps.wav", { type: "audio/wav" }),
      dataUrl: audio.url,
      mimeType: "audio/wav",
      filename: "beeps.wav",
      size: 4,
      source: "local",
    }], "/repo")
    expect(queued).toHaveLength(1)
    expect(queued[0].mimeType).toBe("text/plain")
    expect(queued[0].agentPath).toBe("/tmp/pialo/test/beeps.wav")
    expect(queued[0].serverPath).toBe("/tmp/pialo/test/beeps.wav")
  })

  test("failed host save for unsupported media throws ImageSaveForTextModelError", async () => {
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => (
      files.map(({ filename }) => ({ filename, error: new Error("disk full") }))
    ))
    restores.push(() => write.mockRestore())
    const audio = { type: "file" as const, mime: "audio/wav", url: `data:audio/wav;base64,${btoa("RIFF")}`, filename: "beeps.wav" }
    let caught: unknown = null
    try {
      await filesForModel({ providerID: "provider", modelID: "vision" }, [audio], "/repo")
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ImageSaveForTextModelError)
    expect(caught instanceof ImageSaveForTextModelError ? caught.toastKey : null).toBe("chat.chatInput.toast.textModelImageSaveFailed")
  })

  test("attachmentSaveMode 'all' saves companion copies for inline uploads without duplicating linked or noted files", async () => {
    const originalMode = useUIStore.getState().attachmentSaveMode
    const originalMetadata = useConfigStore.getState().getModelMetadata
    restores.push(() => {
      useUIStore.setState({ attachmentSaveMode: originalMode })
      useConfigStore.setState({ getModelMetadata: originalMetadata })
    })
    useConfigStore.setState({
      getModelMetadata: (providerId, modelId) => ({
        id: modelId,
        providerId,
        modalities: { input: ["text", "image"] },
      }),
    })
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => (
      files.map(({ filename }) => ({ filename, path: `/tmp/pialo/copy/${filename}` }))
    ))
    restores.push(() => write.mockRestore())

    const model = { providerID: "provider", modelID: "vision" }
    const reference: FilePart = { ...text, url: "file:///repo/guide.txt", filename: "guide.txt" }
    const linkedImage: FilePart = { ...image, filename: "shot.png", url: `data:image/png;base64,${btoa("png")}` }
    const files = [text, reference, linkedImage]

    useUIStore.setState({ attachmentSaveMode: "none" })
    expect(await filesForModel(model, files, "/repo")).toEqual(files)
    useUIStore.setState({ attachmentSaveMode: "pasted-images" })
    expect(await filesForModel(model, files, "/repo")).toEqual(files)
    expect(write).not.toHaveBeenCalled()

    useUIStore.setState({ attachmentSaveMode: "all" })
    const sent = await filesForModel(model, files, "/repo", "See [shot.png](/tmp/pialo/already/shot.png)")
    expect(sent).toHaveLength(4)
    expect(sent[0]).toBe(text)
    expect(noteText(sent[1].url)).toContain("[notes.txt](/tmp/pialo/copy/notes.txt)")
    expect(sent[2]).toBe(reference)
    expect(sent[3]).toBe(linkedImage)
    expect(write).toHaveBeenCalledTimes(1)
    expect(await filesForModel(model, sent, "/repo", "See [shot.png](/tmp/pialo/already/shot.png)")).toEqual(sent)
    expect(write).toHaveBeenCalledTimes(1)

    const upload = {
      id: "upload-1",
      file: new File(["notes"], text.filename, { type: text.mime }),
      dataUrl: text.url,
      mimeType: text.mime,
      filename: text.filename,
      size: 5,
      source: "local" as const,
    }
    const queued = await attachedFilesForModel(model, [upload], "/repo")
    expect(queued).toHaveLength(2)
    expect(queued[0]).toBe(upload)
    expect(queued[1].id).toBe("upload-1-saved-copy")
    expect(noteText(queued[1].dataUrl)).toContain("[notes.txt](/tmp/pialo/copy/notes.txt)")
    expect(await attachedFilesForModel(model, queued, "/repo")).toEqual(queued)
    expect(write).toHaveBeenCalledTimes(2)
  })

  test("failed optional copy write under attachmentSaveMode 'all' uses imageCopySaveFailed toast", async () => {
    const originalMode = useUIStore.getState().attachmentSaveMode
    const originalMetadata = useConfigStore.getState().getModelMetadata
    restores.push(() => {
      useUIStore.setState({ attachmentSaveMode: originalMode })
      useConfigStore.setState({ getModelMetadata: originalMetadata })
    })
    useUIStore.setState({ attachmentSaveMode: "all" })
    useConfigStore.setState({
      getModelMetadata: (providerId, modelId) => ({
        id: modelId,
        providerId,
        modalities: { input: ["text", "image"] },
      }),
    })
    const write = spyOn(piClient, "writeHostTempFiles").mockImplementation(async (_directory, files) => (
      files.map(({ filename }) => ({ filename, error: new Error("disk full") }))
    ))
    restores.push(() => write.mockRestore())

    let caught: unknown = null
    try {
      await filesForModel({ providerID: "provider", modelID: "vision" }, [text], "/repo")
    } catch (error) {
      caught = error
    }
    expect(caught instanceof ImageSaveForTextModelError ? caught.toastKey : null).toBe("chat.chatInput.toast.imageCopySaveFailed")
  })
})
