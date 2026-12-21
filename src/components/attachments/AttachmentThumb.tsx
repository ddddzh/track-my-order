import { useEffect, useRef, useState } from 'react';
import { FileText, Image as ImageIcon } from 'lucide-react';
import type { AttachmentRecord } from '../../types/domain';
import {
  getMediaAuthEpoch,
  makeAttachmentPreviewKey,
  releaseAttachmentPreviewKey,
  resolveInlineImagePreviewUrl,
  retainAttachmentPreviewKey,
  subscribeMediaAuthEpoch,
} from '../../lib/attachmentPreview';
import { isImageFileLike, isPdfFileLike } from '../../lib/attachmentTags';

interface AttachmentThumbProps {
  attachment: AttachmentRecord;
  workspaceMode: 'google' | 'memory';
}

export function AttachmentThumb({ attachment, workspaceMode }: AttachmentThumbProps) {
  const [src, setSrc] = useState<string>('');
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [authEpoch, setAuthEpoch] = useState<number>(() => getMediaAuthEpoch());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return subscribeMediaAuthEpoch((nextEpoch) => setAuthEpoch(nextEpoch));
  }, []);

  const isPdf = isPdfFileLike({ type: attachment.mime_type, name: attachment.file_name });
  const isImage =
    !isPdf && isImageFileLike({ type: attachment.mime_type, name: attachment.file_name });

  useEffect(() => {
    if (!isImage || visible) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [isImage, visible]);

  useEffect(() => {
    setFailed(false);
    if (!isImage) {
      setSrc('');
      return;
    }
    if (!visible) return;
    let cancelled = false;
    const retainedKey =
      workspaceMode === 'google' &&
      attachment.drive_file_id &&
      !attachment.drive_file_id.startsWith('mem_') &&
      !attachment.drive_file_id.startsWith('pending_blob:')
        ? makeAttachmentPreviewKey(attachment.drive_file_id)
        : '';
    if (retainedKey) {
      retainAttachmentPreviewKey(retainedKey);
    }
    void resolveInlineImagePreviewUrl(attachment.drive_file_id, {
      workspaceMode,
      size: 'thumb',
    }).then((url) => {
      if (!cancelled) setSrc(url ?? '');
    });
    return () => {
      cancelled = true;
      if (retainedKey) {
        releaseAttachmentPreviewKey(retainedKey);
      }
    };
  }, [attachment.drive_file_id, isImage, visible, workspaceMode, authEpoch]);

  if (isPdf) {
    return (
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FF3B30]/10 text-[#FF3B30] ring-1 ring-black/[0.05]">
        <FileText className="h-5 w-5" />
      </div>
    );
  }

  return (
    <div ref={containerRef} className="h-11 w-11 shrink-0">
      {isImage && src && !failed ? (
        <img
          src={src}
          alt={attachment.file_name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-11 w-11 rounded-xl bg-[#F2F2F7] object-cover ring-1 ring-black/[0.06]"
        />
      ) : (
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F2F2F7] text-[#8E8E93] ring-1 ring-black/[0.05]">
          <ImageIcon className="h-5 w-5" />
        </div>
      )}
    </div>
  );
}
