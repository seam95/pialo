import React from 'react';
import { toast } from '@/components/ui';
import { DiagramEditor } from '@/components/diagram';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useFilesViewTabsStore } from '@/stores/useFilesViewTabsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useI18n } from '@/lib/i18n';
import { useConsumePendingMarkdownPreview } from '@/hooks/useConsumePendingMarkdownPreview';
import { type TextViewMode, type PreviewViewMode } from './fileViewTypes';
import { isFilePathMoveInFlight } from '@/lib/filePathMoves';
import { type useFileSaving, type useFileDraft } from './useFileSaving';
import { type useFileKinds } from './useFileKinds';
import { type useFileFullscreen } from './useFileCanvas';
import { type useFileDocument } from './useFileDocument';
import { type useFileMarkdownPreview } from './useFileMarkdownPreview';
import { type useFileScope } from './useFileScope';
import { type useFileTabs } from './useFileTabs';
import { fileEncodingSaveErrorMessage, fileEncodingToastId } from './fileEncodingSaveError';
import { discardFileDrafts, queueFileWrite, readFileDraft } from '@/lib/fileDrafts';

type DiagramEditorRef = React.RefObject<React.ComponentRef<typeof DiagramEditor> | null>;

export function useFileViewModes() {
  const [textViewMode, setTextViewMode] = React.useState<TextViewMode>('edit');
  const [mdViewMode, setMdViewMode] = React.useState<PreviewViewMode>('edit');
  const [jsonViewMode, setJsonViewMode] = React.useState<'tree' | 'text'>('tree');
  const [htmlViewMode, setHtmlViewMode] = React.useState<PreviewViewMode>('edit');
  const [drawioViewMode, setDrawioViewMode] = React.useState<PreviewViewMode>('preview');
  const [svgViewMode, setSvgViewMode] = React.useState<PreviewViewMode>('preview');
  const [mermaidViewMode, setMermaidViewMode] = React.useState<PreviewViewMode>('preview');
  const [tableViewMode, setTableViewMode] = React.useState<'table' | 'text'>('table');
  const textViewModeByPathRef = React.useRef<Record<string, TextViewMode>>({});
  const mdViewModeByPathRef = React.useRef<Record<string, PreviewViewMode>>({});
  const htmlViewModeByPathRef = React.useRef<Record<string, PreviewViewMode>>({});
  const svgViewModeByPathRef = React.useRef<Record<string, PreviewViewMode>>({});
  const mermaidViewModeByPathRef = React.useRef<Record<string, PreviewViewMode>>({});
  const tableViewModeByPathRef = React.useRef<Record<string, 'table' | 'text'>>({});
  const drawioViewModeByPathRef = React.useRef<Record<string, PreviewViewMode>>({});
  return { textViewMode, setTextViewMode, mdViewMode, setMdViewMode, jsonViewMode, setJsonViewMode, htmlViewMode, setHtmlViewMode, drawioViewMode, setDrawioViewMode, svgViewMode, setSvgViewMode, mermaidViewMode, setMermaidViewMode, tableViewMode, setTableViewMode, textViewModeByPathRef, mdViewModeByPathRef, htmlViewModeByPathRef, svgViewModeByPathRef, mermaidViewModeByPathRef, tableViewModeByPathRef, drawioViewModeByPathRef };
}

export function useFileDiagram() {
  const [drawioRemountNonce, setDrawioRemountNonce] = React.useState(0);
  const diagramAutoSaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const diagramXmlRef = React.useRef('');
  const diagramSavedXmlRef = React.useRef('');
  const pendingDrawioPreviewFrameRef = React.useRef<number | null>(null);
  const pendingCanvasPreviewFrameRef = React.useRef<number | null>(null);
  const diagramEditorRef: DiagramEditorRef = React.useRef<React.ComponentRef<typeof DiagramEditor>>(null);
  const [diagramSaved, setDiagramSaved] = React.useState(false);

  return { drawioRemountNonce, setDrawioRemountNonce, diagramAutoSaveTimerRef, diagramXmlRef, diagramSavedXmlRef, pendingDrawioPreviewFrameRef, pendingCanvasPreviewFrameRef, diagramEditorRef, diagramSaved, setDiagramSaved };
}

export function useFilePreviewModes({ diagram, draft, fileDocument, fileKinds, fileSaving, fullscreen, markdownPreview, scope, tabs, viewModes, files, isMobile, t }: {
  diagram: Pick<ReturnType<typeof useFileDiagram>, 'diagramAutoSaveTimerRef' | 'diagramSavedXmlRef' | 'diagramXmlRef' | 'pendingCanvasPreviewFrameRef' | 'pendingDrawioPreviewFrameRef' | 'setDiagramSaved' | 'setDrawioRemountNonce'>;
  draft: Pick<ReturnType<typeof useFileDraft>, 'autoSaveEnabled' | 'draftContent'>;
  fileDocument: Pick<ReturnType<typeof useFileDocument>, 'fileContent' | 'fileContentRevision' | 'fileLoading' | 'lastLoadedFileStatRef' | 'loadedFileEncoding' | 'loadedFilePath' | 'loadedFilePathRef' | 'pendingPathMoveRef' | 'setArtifactSize'>;
  fileKinds: Pick<ReturnType<typeof useFileKinds>, 'canEdit' | 'isDrawio' | 'isMarkdown'>;
  fileSaving: Pick<ReturnType<typeof useFileSaving>, 'AUTO_SAVE_DELAY' | 'applyLoadedTextContent' | 'editDraft' | 'readFileStat'>;
  fullscreen: Pick<ReturnType<typeof useFileFullscreen>, 'isFullscreen'>;
  markdownPreview: Pick<ReturnType<typeof useFileMarkdownPreview>, 'focusMdPreviewContainer'>;
  scope: Pick<ReturnType<typeof useFileScope>, 'root'>;
  tabs: Pick<ReturnType<typeof useFileTabs>, 'selectedFile' | 'selectedFilePathRef'>;
  viewModes: Pick<ReturnType<typeof useFileViewModes>, 'drawioViewMode' | 'drawioViewModeByPathRef' | 'htmlViewMode' | 'htmlViewModeByPathRef' | 'mdViewMode' | 'mdViewModeByPathRef' | 'mermaidViewModeByPathRef' | 'setDrawioViewMode' | 'setHtmlViewMode' | 'setJsonViewMode' | 'setMdViewMode' | 'setMermaidViewMode' | 'setSvgViewMode' | 'setTableViewMode' | 'setTextViewMode' | 'svgViewModeByPathRef' | 'tableViewModeByPathRef' | 'textViewMode' | 'textViewModeByPathRef'>;
  files: ReturnType<typeof useRuntimeAPIs>['files'];
  isMobile: boolean;
  t: ReturnType<typeof useI18n>['t'];
}) {
  const { diagramAutoSaveTimerRef, diagramSavedXmlRef, diagramXmlRef, pendingDrawioPreviewFrameRef, setDiagramSaved, setDrawioRemountNonce } = diagram;
  const { autoSaveEnabled, draftContent } = draft;
  const { fileContent, fileContentRevision, fileLoading, lastLoadedFileStatRef, loadedFileEncoding, loadedFilePath, loadedFilePathRef, pendingPathMoveRef, setArtifactSize } = fileDocument;
  const { canEdit, isDrawio, isMarkdown } = fileKinds;
  const { AUTO_SAVE_DELAY, applyLoadedTextContent, editDraft, readFileStat } = fileSaving;
  const { isFullscreen } = fullscreen;
  const { focusMdPreviewContainer } = markdownPreview;
  const { root } = scope;
  const { selectedFile, selectedFilePathRef: _selectedFilePathRef } = tabs;
  const { drawioViewMode, drawioViewModeByPathRef, htmlViewMode, htmlViewModeByPathRef, mdViewMode, mdViewModeByPathRef, mermaidViewModeByPathRef, setDrawioViewMode, setHtmlViewMode, setJsonViewMode, setMdViewMode, setMermaidViewMode, setSvgViewMode, setTableViewMode, setTextViewMode, svgViewModeByPathRef, tableViewModeByPathRef, textViewMode, textViewModeByPathRef } = viewModes;

  React.useEffect(() => {
    if (!canEdit && textViewMode === 'edit') {
      setTextViewMode('view');
    }
  }, [canEdit, textViewMode]);

  const MD_VIEWER_MODE_KEY = 'pialo:files:md-viewer-mode';
  const HTML_VIEWER_MODE_KEY = 'pialo:files:html-viewer-mode';
  const JSON_VIEWER_MODE_KEY = 'pialo:files:json-viewer-mode';
  const pendingMarkdownPreviewPath = useUIStore((state) => state.pendingMarkdownPreviewPath);

  React.useEffect(() => {
    const selectedPath = selectedFile?.path;
    if (!selectedPath) {
      return;
    }

    setTextViewMode(textViewModeByPathRef.current[selectedPath] ?? 'edit');

    let mdDefault: PreviewViewMode = 'preview';
    try {
      const stored = localStorage.getItem(MD_VIEWER_MODE_KEY);
      if (stored === 'preview' || stored === 'edit') {
        mdDefault = stored;
      }
    } catch {
      // Ignore localStorage errors
    }
    setMdViewMode(mdViewModeByPathRef.current[selectedPath] ?? mdDefault);

    let htmlDefault: PreviewViewMode = 'preview';
    try {
      const stored = localStorage.getItem(HTML_VIEWER_MODE_KEY);
      if (stored === 'preview' || stored === 'edit') {
        htmlDefault = stored;
      }
    } catch {
      // Ignore localStorage errors
    }
    setHtmlViewMode(htmlViewModeByPathRef.current[selectedPath] ?? htmlDefault);
    setDrawioViewMode(drawioViewModeByPathRef.current[selectedPath] ?? 'preview');
    setSvgViewMode(svgViewModeByPathRef.current[selectedPath] ?? 'preview');
    setMermaidViewMode(mermaidViewModeByPathRef.current[selectedPath] ?? 'preview');
    setTableViewMode(tableViewModeByPathRef.current[selectedPath] ?? 'table');

    let jsonDefault: 'tree' | 'text' = 'tree';
    try {
      const stored = localStorage.getItem(JSON_VIEWER_MODE_KEY);
      if (stored === 'tree' || stored === 'text') {
        jsonDefault = stored;
      }
    } catch {
      // Ignore localStorage errors
    }
    setJsonViewMode(jsonDefault);
  }, [selectedFile?.path]);

  useConsumePendingMarkdownPreview(selectedFile?.path, pendingMarkdownPreviewPath, (path) => {
    mdViewModeByPathRef.current[path] = 'preview';
    setMdViewMode('preview');
  });

  const saveTextViewMode = React.useCallback((mode: TextViewMode) => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) {
      textViewModeByPathRef.current[selectedPath] = mode;
    }
    setTextViewMode(mode);
  }, [selectedFile?.path]);

  const saveMdViewMode = React.useCallback((mode: PreviewViewMode) => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) {
      mdViewModeByPathRef.current[selectedPath] = mode;
    }
    setMdViewMode(mode);
    try {
      localStorage.setItem(MD_VIEWER_MODE_KEY, mode);
    } catch {
      // Ignore localStorage errors
    }
  }, [selectedFile?.path]);

  const getMdViewMode = React.useCallback((): PreviewViewMode => {
    return mdViewMode;
  }, [mdViewMode]);

  const saveSvgViewMode = React.useCallback((mode: PreviewViewMode) => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) svgViewModeByPathRef.current[selectedPath] = mode;
    setSvgViewMode(mode);
  }, [selectedFile?.path]);

  const saveMermaidViewMode = React.useCallback((mode: PreviewViewMode) => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) mermaidViewModeByPathRef.current[selectedPath] = mode;
    setMermaidViewMode(mode);
  }, [selectedFile?.path]);

  const saveTableViewMode = React.useCallback((mode: 'table' | 'text') => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) tableViewModeByPathRef.current[selectedPath] = mode;
    setTableViewMode(mode);
  }, [selectedFile?.path]);

  React.useEffect(() => {
    const selectedPath = selectedFile?.path;
    setArtifactSize(null);
    if (!selectedPath || loadedFilePath !== selectedPath) return;
    let cancelled = false;
    void readFileStat(selectedPath)
      .then((stat) => {
        if (!cancelled && stat) setArtifactSize(stat.size);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fileContentRevision, loadedFilePath, readFileStat, selectedFile?.path]);

  const mdPreviewFocusTargetPath = selectedFile && isMarkdown && getMdViewMode() === 'preview' && !fileLoading
    ? selectedFile.path
    : null;
  React.useEffect(() => {
    if (!mdPreviewFocusTargetPath || isMobile) return;
    focusMdPreviewContainer();
  }, [focusMdPreviewContainer, isFullscreen, isMobile, mdPreviewFocusTargetPath]);

  const saveJsonViewMode = React.useCallback((mode: 'tree' | 'text') => {
    setJsonViewMode(mode);
    try {
      localStorage.setItem(JSON_VIEWER_MODE_KEY, mode);
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  const saveHtmlViewMode = React.useCallback((mode: PreviewViewMode) => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) {
      htmlViewModeByPathRef.current[selectedPath] = mode;
    }
    setHtmlViewMode(mode);
    try {
      localStorage.setItem(HTML_VIEWER_MODE_KEY, mode);
    } catch {
      // Ignore localStorage errors
    }
  }, [selectedFile?.path]);

  const saveDrawioViewMode = React.useCallback((mode: PreviewViewMode) => {
    const selectedPath = selectedFile?.path;
    if (selectedPath) {
      drawioViewModeByPathRef.current[selectedPath] = mode;
    }
    if (diagramAutoSaveTimerRef.current) {
      clearTimeout(diagramAutoSaveTimerRef.current);
      diagramAutoSaveTimerRef.current = null;
    }
    if (pendingDrawioPreviewFrameRef.current !== null) {
      cancelAnimationFrame(pendingDrawioPreviewFrameRef.current);
      pendingDrawioPreviewFrameRef.current = null;
    }
    if (mode === 'edit') {
      editDraft(diagramXmlRef.current || fileContent);
      setDrawioViewMode(mode);
    } else {
      diagramXmlRef.current = draftContent;
      const pathAtToggle = selectedPath;
      setDrawioViewMode('edit');
      pendingDrawioPreviewFrameRef.current = requestAnimationFrame(() => {
        pendingDrawioPreviewFrameRef.current = requestAnimationFrame(() => {
          pendingDrawioPreviewFrameRef.current = null;
          if (root && pathAtToggle && useFilesViewTabsStore.getState().byRoot[root]?.selectedPath !== pathAtToggle) {
            return;
          }
          setDrawioRemountNonce((value) => value + 1);
          setDrawioViewMode('preview');
        });
      });
      return;
    }
  }, [draftContent, editDraft, fileContent, root, selectedFile?.path]);

  const saveDiagramXml = React.useCallback(async (path: string, xml: string) => {
    if (!files.writeFile || xml === diagramSavedXmlRef.current) {
      return false;
    }
    if (pendingPathMoveRef.current || isFilePathMoveInFlight(path)) {
      return false;
    }

    const keptBeforeWrite = readFileDraft(path);
    const writeFile = files.writeFile;
    let result: Awaited<ReturnType<NonNullable<typeof files.writeFile>>>;
    try {
      result = await queueFileWrite(path, () => writeFile(path, xml, { encoding: loadedFileEncoding }));
    } catch (error) {
      const encodingMessage = fileEncodingSaveErrorMessage(error, t);
      if (!encodingMessage) throw error;
      toast.error(encodingMessage, { id: fileEncodingToastId(path) });
      return false;
    }
    if (!result?.success) {
      toast.error(t('filesView.toast.writeFileFailed'));
      return false;
    }

    const stat = await readFileStat(path).catch(() => null);
    if (loadedFilePathRef.current === path) {
      if (stat) {
        lastLoadedFileStatRef.current = stat;
      }
      applyLoadedTextContent(xml);
    }
    if (keptBeforeWrite) discardFileDrafts([path], keptBeforeWrite);
    return true;
  }, [applyLoadedTextContent, files, loadedFileEncoding, readFileStat, t]);

  React.useEffect(() => {
    return () => {
      if (diagramAutoSaveTimerRef.current) {
        clearTimeout(diagramAutoSaveTimerRef.current);
        diagramAutoSaveTimerRef.current = null;
      }
      if (pendingDrawioPreviewFrameRef.current !== null) {
        cancelAnimationFrame(pendingDrawioPreviewFrameRef.current);
        pendingDrawioPreviewFrameRef.current = null;
      }
    };
  }, [drawioViewMode, selectedFile?.path]);

  const handleDiagramChange = React.useCallback((xml: string) => {
    diagramXmlRef.current = xml;
    if (!autoSaveEnabled || !selectedFile?.path || drawioViewMode !== 'preview' || !files.writeFile) {
      return;
    }

    if (diagramAutoSaveTimerRef.current) {
      clearTimeout(diagramAutoSaveTimerRef.current);
    }

    const path = selectedFile.path;
    diagramAutoSaveTimerRef.current = setTimeout(() => {
      diagramAutoSaveTimerRef.current = null;
      void saveDiagramXml(path, xml).then((saved) => {
        if (!saved) return;
        setDiagramSaved(true);
        setTimeout(() => setDiagramSaved(false), 1500);
      }).catch((error) => {
        toast.error(error instanceof Error ? error.message : t('filesView.toast.saveFailed'));
      });
    }, AUTO_SAVE_DELAY);
  }, [autoSaveEnabled, drawioViewMode, files.writeFile, saveDiagramXml, selectedFile?.path, t]);

  const diagramEditorXml = React.useMemo(() => {
    if (!isDrawio) {
      return fileContent;
    }
    return diagramXmlRef.current || draftContent || fileContent;
  }, [draftContent, fileContent, isDrawio]);

  const getHtmlViewMode = React.useCallback((): PreviewViewMode => {
    return htmlViewMode;
  }, [htmlViewMode]);

  return {
  saveTextViewMode, saveMdViewMode, getMdViewMode, saveSvgViewMode, saveMermaidViewMode, saveTableViewMode,
  saveJsonViewMode, saveHtmlViewMode, saveDrawioViewMode, saveDiagramXml, handleDiagramChange,
  diagramEditorXml, getHtmlViewMode,
  };
}
