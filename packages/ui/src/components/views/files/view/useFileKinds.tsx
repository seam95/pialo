import React from 'react';
import { isAudioFile, isBinaryFile, isDelimitedTableFile, isDrawioFile, isFontFile, isImageFile, isMermaidFile, isNotebookFile, isPdfFile, isSvgFile, isVideoFile } from '@/lib/toolHelpers';
import { getDisplayPath } from './fileViewPaths';
import { isMarkdownFile, isJsonFile, isHtmlFile } from './fileViewKinds';
import { type useFileDocument } from './useFileDocument';
import { type useFileScope } from './useFileScope';
import { type useFileTabs } from './useFileTabs';
import { type useFileViewModes } from './useFilePreviewModes';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';

export function useFileKinds({ fileDocument, scope, tabs, viewModes, files }: {
  fileDocument: Pick<ReturnType<typeof useFileDocument>, 'contentDetectedBinary' | 'fileContent' | 'loadedFileEncoding'>;
  scope: Pick<ReturnType<typeof useFileScope>, 'root'>;
  tabs: Pick<ReturnType<typeof useFileTabs>, 'selectedFile' | 'selectedFileIsOutsideWorkspace' | 'selectedFilePath'>;
  viewModes: Pick<ReturnType<typeof useFileViewModes>, 'drawioViewMode' | 'htmlViewMode' | 'jsonViewMode' | 'mdViewMode' | 'mermaidViewMode' | 'svgViewMode' | 'tableViewMode' | 'textViewMode'>;
  files: ReturnType<typeof useRuntimeAPIs>['files'];
}) {
  const { contentDetectedBinary, fileContent, loadedFileEncoding } = fileDocument;
  const { root } = scope;
  const { selectedFile, selectedFileIsOutsideWorkspace, selectedFilePath } = tabs;
  const { drawioViewMode, htmlViewMode, jsonViewMode, mdViewMode, mermaidViewMode, svgViewMode, tableViewMode, textViewMode } = viewModes;

  const isSelectedImage = Boolean(selectedFile?.path && isImageFile(selectedFile.path));
  const isSelectedSvg = Boolean(selectedFile?.path && isSvgFile(selectedFile.path));
  const isSvgSource = isSelectedSvg && svgViewMode === 'edit';
  const isSelectedPdf = Boolean(selectedFile?.path && isPdfFile(selectedFile.path));
  const isSelectedVideo = Boolean(selectedFile?.path && isVideoFile(selectedFile.path));
  const isSelectedMedia = isSelectedVideo || Boolean(selectedFile?.path && isAudioFile(selectedFile.path));
  const isSelectedFont = Boolean(selectedFile?.path && isFontFile(selectedFile.path));
  const isSelectedBinary = Boolean(
    selectedFile?.path
    && (isBinaryFile(selectedFile.path) || contentDetectedBinary)
  );
  const isUnsupportedBinary = isSelectedBinary && !isSelectedImage && !isSelectedPdf && !isSelectedMedia && !isSelectedFont;
  const isSelectedNonText = isSelectedBinary || (isSelectedImage && !isSvgSource);

  const displaySelectedPath = React.useMemo(() => {
    return getDisplayPath(root, selectedFilePath);
  }, [selectedFilePath, root]);

  const canCopy = Boolean(selectedFile && (!isSelectedImage || isSelectedSvg) && !isSelectedPdf && !isUnsupportedBinary && fileContent.length > 0);
  const canCopyPath = Boolean(selectedFile && displaySelectedPath.length > 0);
  const hasUnknownEncoding = loadedFileEncoding === 'unknown';
  const canEdit = Boolean(selectedFile && !selectedFileIsOutsideWorkspace && !isSelectedBinary && !hasUnknownEncoding && (!isSelectedImage || isSelectedSvg) && files.writeFile);
  const isTextFile = Boolean(selectedFile && !isSelectedBinary && (!isSelectedImage || isSvgSource));
  const isMarkdown = Boolean(selectedFile?.path && isMarkdownFile(selectedFile.path));
  const isJson = Boolean(selectedFile?.path && isJsonFile(selectedFile.path));
  const isHtml = Boolean(selectedFile?.path && isHtmlFile(selectedFile.path));
  const isDrawio = Boolean(selectedFile?.path && isDrawioFile(selectedFile.path));
  const isMermaid = Boolean(selectedFile?.path && isMermaidFile(selectedFile.path));
  const isTable = !contentDetectedBinary && Boolean(selectedFile?.path && isDelimitedTableFile(selectedFile.path));
  const isNotebook = Boolean(selectedFile?.path && isNotebookFile(selectedFile.path));
  const isTableView = isTable || isNotebook;
  const canUseShikiFileView = isTextFile && !isMarkdown && !isDrawio
    && !(isHtml && htmlViewMode === 'preview')
    && !(isSelectedSvg && svgViewMode === 'preview')
    && !(isMermaid && mermaidViewMode === 'preview')
    && !(isTableView && tableViewMode === 'table');
  const isEditingFile = (isMarkdown && mdViewMode === 'edit')
    || (isHtml && htmlViewMode === 'edit')
    || (isSelectedSvg && svgViewMode === 'edit')
    || (isMermaid && mermaidViewMode === 'edit')
    || (isTableView && tableViewMode === 'text')
    || (isJson && jsonViewMode === 'text')
    || (!isMarkdown && !isHtml && !isJson && !isSelectedSvg && !isMermaid && !isTableView && textViewMode === 'edit');
  const sourceEditorShown = (isDrawio ? drawioViewMode !== 'preview' : isEditingFile)
    && !(canUseShikiFileView && textViewMode === 'view');
  return {
  isUnsupportedBinary, isSelectedNonText, displaySelectedPath, canCopy,
  isSelectedImage, isSelectedSvg, isSvgSource, isSelectedPdf, isSelectedVideo, isSelectedMedia, isSelectedFont,
  canCopyPath, canEdit, hasUnknownEncoding, isTextFile, isMarkdown, isJson, isHtml, isDrawio, isMermaid,
  isTable, isNotebook, isTableView, canUseShikiFileView, sourceEditorShown,
  };
}
