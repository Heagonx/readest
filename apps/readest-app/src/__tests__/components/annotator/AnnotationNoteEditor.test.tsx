// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));

const { mockAppService } = vi.hoisted(() => ({ mockAppService: {} }));

vi.mock('@/context/EnvContext', () => ({
  // Stable across renders, like the real provider's state value.
  useEnv: () => ({ appService: mockAppService }),
}));

const mockSelectFiles = vi.fn();
vi.mock('@/hooks/useFileSelector', () => ({
  useFileSelector: () => ({ selectFiles: mockSelectFiles }),
}));

const mockImportNoteImage = vi.fn();
vi.mock('@/services/noteImages', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/noteImages')>();
  return { ...actual, importNoteImage: mockImportNoteImage };
});

const { default: AnnotationNoteEditor } = await import(
  '@/app/reader/components/annotator/AnnotationNoteEditor'
);

afterEach(cleanup);

describe('AnnotationNoteEditor', () => {
  it('opens focused and ready to type', () => {
    render(<AnnotationNoteEditor value='' onSave={vi.fn()} onCancel={vi.fn()} />);

    const editor = screen.getByRole('textbox');
    expect(document.activeElement).toBe(editor);
  });

  it('seeds the draft with the existing note text', () => {
    render(<AnnotationNoteEditor value='earlier thought' onSave={vi.fn()} onCancel={vi.fn()} />);

    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('earlier thought');
  });

  it('saves what was typed', () => {
    const onSave = vi.fn();
    render(<AnnotationNoteEditor value='' onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'fresh thought' } });
    fireEvent.click(screen.getByText('Save'));

    expect(onSave).toHaveBeenCalledWith('fresh thought');
  });

  it('cancels from the button and from Escape', () => {
    const onCancel = vi.fn();
    render(<AnnotationNoteEditor value='' onSave={vi.fn()} onCancel={onCancel} />);

    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('carries the shared note-editor test id so both surfaces are drivable', () => {
    render(<AnnotationNoteEditor value='' onSave={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByTestId('booknote-note-editor')).toBeTruthy();
  });

  it('offers an Add Image button', () => {
    render(<AnnotationNoteEditor value='' onSave={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByText('Add Image')).toBeTruthy();
  });

  it('inserts the picked image as an attachment reference and saves it with the note', async () => {
    const attachment = {
      id: 'img-1',
      contentId: 'content-1',
      filename: 'photo.png',
      mimeType: 'image/png',
      byteSize: 1234,
      createdAt: 2000,
    };
    mockSelectFiles.mockResolvedValue({
      files: [{ file: new File(['x'], 'photo.png', { type: 'image/png' }) }],
    });
    mockImportNoteImage.mockResolvedValue(attachment);
    const onSave = vi.fn();
    render(<AnnotationNoteEditor value='' onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByText('Add Image'));

    await waitFor(() =>
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain(
        '![](attachment:img-1)',
      ),
    );
    fireEvent.click(screen.getByText('Save'));

    expect(onSave).toHaveBeenCalledWith('![](attachment:img-1)', [attachment]);
  });

  it('removing an image also removes its reference from the text', async () => {
    const attachment = {
      id: 'img-1',
      contentId: 'content-1',
      filename: 'photo.png',
      mimeType: 'image/png',
      byteSize: 1234,
      createdAt: 2000,
    };
    mockSelectFiles.mockResolvedValue({
      files: [{ file: new File(['x'], 'photo.png', { type: 'image/png' }) }],
    });
    mockImportNoteImage.mockResolvedValue(attachment);
    const onSave = vi.fn();
    render(<AnnotationNoteEditor value='' onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByText('Add Image'));
    await waitFor(() =>
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain(
        '![](attachment:img-1)',
      ),
    );
    fireEvent.click(screen.getByLabelText('Remove image'));
    fireEvent.click(screen.getByText('Save'));

    expect(onSave).toHaveBeenCalledWith('', []);
  });
});
