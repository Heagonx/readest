import clsx from 'clsx';
import React, { useRef, useState } from 'react';
import { MdClose } from 'react-icons/md';

import { useTranslation } from '@/hooks/useTranslation';
import { useEnv } from '@/context/EnvContext';
import { useFileSelector } from '@/hooks/useFileSelector';
import { eventDispatcher } from '@/utils/event';
import TextButton from '@/components/TextButton';
import TextEditor from '@/components/TextEditor';
import type { TextEditorRef } from '@/components/TextEditor';
import { NoteImageAttachment } from '@/types/book';
import { NOTE_IMAGE_MAX_COUNT, importNoteImage, isNoteImageLocalOnly } from '@/services/noteImages';
import { useNoteImageSrcs } from '../../hooks/useNoteImageSrcs';

interface AnnotationNoteEditorProps {
  value: string;
  attachments?: NoteImageAttachment[];
  isVertical?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onSave: (note: string, attachments?: NoteImageAttachment[]) => void;
  onCancel: () => void;
}

/**
 * The note editor the "Annotate" action opens on the selection itself — hosted
 * by the toolbar popup on desktop and by NoteEditorSheet on phone-sized
 * screens. Shares `booknote-note-editor` with the sidebar's inline editor so
 * both surfaces are drivable by the same tests; only one is ever presented at
 * a time.
 *
 * Images are Markdown references (`![](attachment:<id>)`) plus a thumbnail
 * strip below the field — the field itself stays a plain textarea, so there
 * is no rich-text editing. Images are stored on this device only until M3
 * wires cloud sync; the strip says so.
 */
const AnnotationNoteEditor: React.FC<AnnotationNoteEditorProps> = ({
  value,
  attachments = [],
  isVertical,
  className,
  style,
  onSave,
  onCancel,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { selectFiles } = useFileSelector(appService, _);
  const [draftText, setDraftText] = useState(value);
  const [draftAttachments, setDraftAttachments] = useState<NoteImageAttachment[]>(attachments);
  const [attachmentsTouched, setAttachmentsTouched] = useState(false);
  const editorRef = useRef<TextEditorRef>(null);
  const imageSrcs = useNoteImageSrcs(draftAttachments);

  const save = () => {
    // Keep the no-image call shape (`onSave(text)`) so existing callers and
    // tests are unaffected; only pass attachments when they were touched.
    // An attachment only survives when the text still references it — deleting
    // its `![](attachment:<id>)` line deletes the image with it.
    if (attachmentsTouched) {
      onSave(
        draftText,
        draftAttachments.filter((attachment) => draftText.includes(`attachment:${attachment.id}`)),
      );
    } else onSave(draftText);
  };

  const insertAtCursor = (text: string) => {
    const element = editorRef.current?.getElement();
    const start = element?.selectionStart ?? draftText.length;
    const end = element?.selectionEnd ?? draftText.length;
    const before = draftText.slice(0, start);
    const after = draftText.slice(end);
    const prefix = before && !before.endsWith('\n') ? '\n' : '';
    const suffix = after && !after.startsWith('\n') ? '\n' : '';
    setDraftText(`${before}${prefix}${text}${suffix}${after}`);
    const caret = before.length + prefix.length + text.length;
    requestAnimationFrame(() => {
      const el = editorRef.current?.getElement();
      if (el) {
        el.focus();
        el.setSelectionRange(caret, caret);
      }
    });
  };

  const handleInsertImage = async () => {
    if (!appService) return;
    if (draftAttachments.length >= NOTE_IMAGE_MAX_COUNT) {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('At most {{count}} images per note', { count: NOTE_IMAGE_MAX_COUNT }),
      });
      return;
    }
    const { files, error } = await selectFiles({ type: 'images', multiple: true });
    if (error || files.length === 0) return;
    const remaining = NOTE_IMAGE_MAX_COUNT - draftAttachments.length;
    if (files.length > remaining) {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('At most {{count}} images per note', { count: NOTE_IMAGE_MAX_COUNT }),
      });
    }
    const imported: NoteImageAttachment[] = [];
    for (const selected of files.slice(0, remaining)) {
      try {
        imported.push(await importNoteImage(appService, selected.file ?? selected.path!));
      } catch {
        eventDispatcher.dispatch('toast', {
          type: 'error',
          message: _('Failed to add image. Please try again.'),
        });
      }
    }
    if (imported.length === 0) return;
    insertAtCursor(imported.map((attachment) => `![](attachment:${attachment.id})`).join('\n'));
    setDraftAttachments([...draftAttachments, ...imported]);
    setAttachmentsTouched(true);
  };

  const handleRemoveAttachment = (id: string) => {
    setDraftAttachments(draftAttachments.filter((attachment) => attachment.id !== id));
    setDraftText(
      draftText.replace(new RegExp(`!\\[[^\\]]*\\]\\(attachment:${id}\\)\\n?`, 'g'), ''),
    );
    setAttachmentsTouched(true);
  };

  return (
    // `content` carries the responsive base font size (16 / 18.4 / 20px) that
    // `font-size-sm` inside the editor is relative to. The sidebar's row has it
    // from `li.content`; without it here the popup and sheet fell back to the
    // root 16px and rendered a size smaller than the sidebar's editor.
    <div data-testid='booknote-note-editor' className={clsx('content', className)} style={style}>
      {/* The host sizes this editor (a fixed popup card, or 60% of the screen
          in the sheet), so the text area takes the slack and the action row
          stays pinned to the bottom edge instead of floating under a
          content-sized textarea. */}
      <div className={clsx('flex h-full min-h-0 gap-2 p-4', isVertical ? 'flex-row' : 'flex-col')}>
        <TextEditor
          ref={editorRef}
          value={draftText}
          onChange={setDraftText}
          onSave={save}
          onEscape={onCancel}
          className={clsx(
            'min-h-0 flex-1 overflow-y-auto placeholder-shown:[direction:inherit]',
            isVertical && 'writing-vertical-rl',
          )}
          placeholder={_('Add Note')}
          autoResize={false}
          spellCheck={false}
          autoFocus
        />
        {draftAttachments.length > 0 && (
          <div className='flex shrink-0 items-center gap-2 overflow-x-auto' dir='ltr'>
            {draftAttachments.map((attachment) => (
              <div key={attachment.id} className='relative shrink-0'>
                {imageSrcs[attachment.id] ? (
                  <img
                    src={imageSrcs[attachment.id]}
                    alt={attachment.alt ?? attachment.filename}
                    className='h-16 w-auto max-w-32 rounded object-cover'
                  />
                ) : (
                  <div className='flex h-16 w-24 items-center justify-center rounded bg-base-200 px-1 text-center text-xs'>
                    {attachment.filename}
                  </div>
                )}
                <button
                  onClick={() => handleRemoveAttachment(attachment.id)}
                  aria-label={_('Remove image')}
                  className='absolute top-0 right-0 rounded-full bg-base-100 p-0.5 text-base-content/70'
                >
                  <MdClose size={12} />
                </button>
              </div>
            ))}
            {draftAttachments.some(isNoteImageLocalOnly) && (
              <span className='shrink-0 text-xs text-base-content/50'>{_('Local only')}</span>
            )}
          </div>
        )}
        <div className={clsx('flex shrink-0 justify-end gap-3', isVertical && 'flex-col')}>
          <TextButton
            onClick={handleInsertImage}
            disabled={!appService || draftAttachments.length >= NOTE_IMAGE_MAX_COUNT}
            className='mr-auto'
          >
            {_('Add Image')}
          </TextButton>
          <TextButton onClick={onCancel}>{_('Cancel')}</TextButton>
          <TextButton onClick={save}>{_('Save')}</TextButton>
        </div>
      </div>
    </div>
  );
};

export default AnnotationNoteEditor;
