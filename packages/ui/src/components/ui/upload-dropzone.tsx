'use client';

import * as React from 'react';
import { cn } from '@spareparts/ui/lib/utils';

/**
 * Accessible multi-file dropzone.
 *
 * @remarks Keyboard users operate the underlying button; pointer users can
 * click or drop files anywhere on the zone. The component owns no upload
 * logic: it reports selected files and otherwise stays presentational, so
 * each surface keeps its own validation, governance and pipeline. Visual
 * affordances (borders, focus treatment) follow the thin-focus rule: rings
 * and borders stay at 1px.
 */
export interface UploadDropzoneProps {
  /** MIME accept list forwarded to the file input, e.g. `image/jpeg,image/png`. */
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  /** Primary instruction copy, e.g. "Drop images here or browse". */
  label: React.ReactNode;
  /** Secondary constraint copy, e.g. size and type limits. */
  hint?: React.ReactNode;
  className?: string;
  id?: string;
}

export function UploadDropzone({
  accept,
  multiple = true,
  disabled = false,
  onFiles,
  label,
  hint,
  className,
  id,
}: UploadDropzoneProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const inputId = React.useId();
  const [dragActive, setDragActive] = React.useState(false);
  const dragDepth = React.useRef(0);

  const emit = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onFiles(Array.from(fileList));
  };

  return (
    <div
      data-slot="upload-dropzone"
      data-drag-active={dragActive || undefined}
      className={cn(
        'relative flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input px-4 py-6 text-center transition-colors',
        dragActive && 'border-ring bg-muted/50',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
      onDragEnter={(event) => {
        event.preventDefault();
        if (disabled) return;
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragActive(false);
        if (disabled) return;
        emit(event.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        id={id ?? inputId}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          emit(event.target.files);
          // Reset so picking the same file twice still fires change.
          event.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={disabled}
        aria-describedby={hint ? `${id ?? inputId}-hint` : undefined}
        className="rounded-sm text-sm font-medium text-foreground outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </button>
      {hint ? (
        <p id={`${id ?? inputId}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
