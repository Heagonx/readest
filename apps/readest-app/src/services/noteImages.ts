import { computeTextureContentId } from '@/services/imageService';
import { NoteImageAttachment } from '@/types/book';
import { BookNote } from '@/types/book';
import { BaseDir } from '@/types/system';
import { compressNoteImage, getImageMimeType, getImageSize } from '@/utils/image';
import { partialMD5 } from '@/utils/md5';
import { uniqueId } from '@/utils/misc';
import { getFilename } from '@/utils/path';

/** Approved limits (PLAN.md §6): one image ≤ 2 MB after compression, long
 * edge ≤ 1600 px, JPEG quality 0.82, at most 5 images per note. */
export const NOTE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const NOTE_IMAGE_MAX_EDGE = 1600;
export const NOTE_IMAGE_JPEG_QUALITY = 0.82;
export const NOTE_IMAGE_MAX_COUNT = 5;

/** Subdirectory of the `Images` base that holds note images. */
export const NOTE_IMAGES_DIR = 'note-images';

/**
 * The storage surface note images need: the `AppService` subset (components
 * pass `appService` straight in) — `FileSystem` is not reachable from UI
 * code, its instance lives protected inside the service.
 */
export interface NoteImageStore {
  createDir(path: string, base: BaseDir, recursive?: boolean): Promise<void>;
  writeFile(path: string, base: BaseDir, content: string | ArrayBuffer | File): Promise<void>;
  deleteFile(path: string, base: BaseDir): Promise<void>;
  deleteDir(path: string, base: BaseDir, recursive?: boolean): Promise<void>;
  exists(path: string, base: BaseDir): Promise<boolean>;
  openFile(path: string, base: BaseDir, filename?: string): Promise<File>;
  resolveFilePath(path: string, base: BaseDir): Promise<string>;
  getImageURL(path: string): Promise<string>;
}

/** Path of an attachment's file, relative to the `Images` base. */
export const noteImageRelativePath = (attachment: NoteImageAttachment): string =>
  `${NOTE_IMAGES_DIR}/${attachment.contentId}/${attachment.filename}`;

/** True while the image has never been synced: M1 images are all local-only. */
export const isNoteImageLocalOnly = (attachment: NoteImageAttachment): boolean =>
  !attachment.remoteUrl;

/**
 * Import an image file into `Images/note-images/<contentId>/` and describe
 * it as a `NoteImageAttachment`. Same shape as texture import
 * (services/imageService.ts `importImage`): the content id is
 * `md5(partialMD5 | byteSize | filename)`, so importing the same bytes
 * under the same name twice writes the file once. The image is compressed
 * to the approved limits first; SVG and GIF pass through uncompressed.
 *
 * `file` is a web `File` or, on Tauri, the picked path (see
 * hooks/useFileSelector.ts `SelectedFile`).
 */
export async function importNoteImage(
  store: NoteImageStore,
  file: File | string,
  now: number = Date.now(),
): Promise<NoteImageAttachment> {
  let source: File;
  if (typeof file === 'string') {
    source = await store.openFile(file, 'None');
  } else {
    source = file;
  }
  const filename = getFilename(source.name || (typeof file === 'string' ? file : 'image'));
  const bytes = new Uint8Array(await source.arrayBuffer());
  const mimeType = getImageMimeType(bytes) || source.type;
  if (!mimeType || !mimeType.startsWith('image/')) {
    throw new Error(`Not an image file: ${filename}`);
  }

  const compressed = await compressNoteImage(new Blob([bytes], { type: mimeType }), {
    maxEdge: NOTE_IMAGE_MAX_EDGE,
    quality: NOTE_IMAGE_JPEG_QUALITY,
    maxBytes: NOTE_IMAGE_MAX_BYTES,
  });
  const finalBuffer = await compressed.arrayBuffer();
  const finalBytes = new Uint8Array(finalBuffer);
  const finalMime = getImageMimeType(finalBytes) || mimeType;
  const size = getImageSize(finalBytes);
  const storedFile = new File([finalBytes], filename, { type: finalMime });
  const contentId = computeTextureContentId(
    await partialMD5(storedFile),
    finalBytes.length,
    filename,
  );
  const relativePath = `${NOTE_IMAGES_DIR}/${contentId}/${filename}`;

  if (!(await store.exists(relativePath, 'Images'))) {
    await store.createDir(`${NOTE_IMAGES_DIR}/${contentId}`, 'Images', true);
    await store.writeFile(relativePath, 'Images', finalBuffer);
  }

  return {
    id: uniqueId(),
    contentId,
    filename,
    mimeType: finalMime,
    byteSize: finalBytes.length,
    width: size?.width,
    height: size?.height,
    alt: filename,
    createdAt: now,
  };
}

/**
 * Remove an attachment's file once no live (`!deletedAt`) note still
 * references its `contentId`. Other notes sharing the same content keep the
 * file. Best-effort: a failed delete must not block saving the note.
 */
export async function deleteNoteImage(
  store: NoteImageStore,
  attachment: NoteImageAttachment,
  booknotes: readonly BookNote[],
): Promise<void> {
  const stillReferenced = booknotes.some(
    (note) =>
      !note.deletedAt &&
      note.attachments?.some((other) => other.contentId === attachment.contentId),
  );
  if (stillReferenced) return;
  try {
    await store.deleteFile(noteImageRelativePath(attachment), 'Images');
    await store.deleteDir(`${NOTE_IMAGES_DIR}/${attachment.contentId}`, 'Images', true);
  } catch (error) {
    console.warn('Failed to delete note image file', attachment.contentId, error);
  }
}

/**
 * Resolve an attachment to a URL the `<img>` tag can use: the local file
 * first (works offline), the synced `remoteUrl` when the file is not on
 * this device yet (M3), and `null` when neither is available — the caller
 * renders placeholder text instead. Never returns a `blob:`/`data:` URL
 * for persistence; callers use the result only for the current render.
 */
export async function resolveNoteImageSrc(
  store: NoteImageStore,
  attachment: NoteImageAttachment,
): Promise<string | null> {
  const relativePath = noteImageRelativePath(attachment);
  try {
    if (await store.exists(relativePath, 'Images')) {
      const fullPath = await store.resolveFilePath(relativePath, 'Images');
      return await store.getImageURL(fullPath);
    }
  } catch (error) {
    console.warn('Failed to resolve note image', attachment.contentId, error);
  }
  return attachment.remoteUrl ?? null;
}
