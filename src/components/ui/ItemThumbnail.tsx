import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  getCachedThumbnailBlobUrl,
  getMediaAuthEpoch,
  makeThumbnailMemoryKey,
  releaseThumbnailMemoryKey,
  resolveDriveThumbnailShared,
  retainThumbnailMemoryKey,
  subscribeMediaAuthEpoch,
} from '../../lib/thumbnailCache';
import { useI18n } from '../../i18n';
import { useModalStackRegistration } from './SheetModal';

interface ItemThumbnailProps {
  imageUrl: string;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
  previewable?: boolean;
}

export function ItemThumbnail({
  imageUrl,
  alt,
  size = 'md',
  previewable = true,
}: ItemThumbnailProps) {
  const { dict } = useI18n();
  const [resolvedSrc, setResolvedSrc] = useState<string>('');
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [authEpoch, setAuthEpoch] = useState<number>(() => getMediaAuthEpoch());

  useModalStackRegistration(lightboxOpen, () => setLightboxOpen(false));

  useEffect(() => {
    return subscribeMediaAuthEpoch((nextEpoch) => {
      setAuthEpoch(nextEpoch);
    });
  }, []);

  const trimmed = (imageUrl ?? '').trim();

  useEffect(() => {
    setFailed(false);
    if (!trimmed) {
      setResolvedSrc('');
      return;
    }

    if (trimmed.startsWith('drive:')) {
      const fileId = trimmed.slice('drive:'.length).trim();
      if (!fileId) {
        setResolvedSrc('');
        return;
      }

      const memKey = makeThumbnailMemoryKey(fileId);
      retainThumbnailMemoryKey(memKey);

      const cachedMem = getCachedThumbnailBlobUrl(memKey);
      if (cachedMem) {
        setResolvedSrc(cachedMem);
        return () => {
          releaseThumbnailMemoryKey(memKey);
        };
      }

      let cancelled = false;
      void resolveDriveThumbnailShared(fileId, memKey).then((url) => {
        if (!cancelled) {
          setResolvedSrc(url);
        }
      });

      return () => {
        cancelled = true;
        releaseThumbnailMemoryKey(memKey);
      };
    }

    setResolvedSrc(trimmed);
  }, [trimmed, authEpoch]);

  // Rule: "有就显示，没有不显示" — never render an empty placeholder box!
  if (!trimmed || !resolvedSrc || failed) {
    return null;
  }

  const sizeClass =
    size === 'sm'
      ? 'h-10 w-10 rounded-[9px]'
      : size === 'lg'
        ? 'h-16 w-16 rounded-[12px]'
        : 'h-12 w-12 rounded-[10px]';

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          if (!previewable) return;
          e.stopPropagation();
          setLightboxOpen(true);
        }}
        className={`relative shrink-0 overflow-hidden bg-[#F2F2F7] ring-1 ring-black/[0.06] ${sizeClass} ${
          previewable ? 'cursor-zoom-in active:scale-95 transition' : 'cursor-default'
        }`}
      >
        <img
          src={resolvedSrc}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </button>

      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt || dict.app.name}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label={dict.app.close}
            className="fixed right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={resolvedSrc}
            alt={alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-[92vw] rounded-2xl bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
