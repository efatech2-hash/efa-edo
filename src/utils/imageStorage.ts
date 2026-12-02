import imageCompression from 'browser-image-compression';
import type React from 'react';
import { supabase } from './supabase';

const COMPRESSION_OPTIONS = {
  maxSizeMB: 0.4,
  maxWidthOrHeight: 1200,
  fileType: 'image/webp',
  useWebWorker: true,
};

const COMPRESSION_OPTIONS_FALLBACK = {
  maxSizeMB: 0.4,
  maxWidthOrHeight: 1200,
  fileType: 'image/webp',
  useWebWorker: false,
};

/**
 * Compresse silencieusement une image (File ou Blob) en WebP (< 400 Ko, max 1200px)
 * sans jamais refuser ni bloquer une photo, même lourde (3-10 Mo+).
 */
export async function compressImageSilently(input: File | Blob): Promise<Blob> {
  const fileInput =
    input instanceof File
      ? input
      : new File([input], `photo_${Date.now()}.jpg`, {
          type: input.type || 'image/jpeg',
        });

  try {
    return await imageCompression(fileInput, COMPRESSION_OPTIONS);
  } catch {
    try {
      // Fallback sans WebWorker si l'environnement restreint les workers
      return await imageCompression(fileInput, COMPRESSION_OPTIONS_FALLBACK);
    } catch {
      // Ultime repli sur canvas local pour garantir qu'aucune photo n'est jamais bloquée
      try {
        return await compressViaCanvasFallback(fileInput, 1200, 0.8);
      } catch {
        return fileInput;
      }
    }
  }
}

async function compressViaCanvasFallback(
  file: File,
  maxSize: number,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxSize || height > maxSize) {
          if (width > height) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          } else {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url);
            if (blob) resolve(blob);
            else reject(new Error('Canvas toBlob failed'));
          },
          'image/webp',
          quality
        );
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read compressed blob'));
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Compresse automatiquement l'image en arrière-plan puis l'envoie vers Supabase Storage
 * dans le bucket 'portfolios' sous le chemin unique : artisan_<ID>/<timestamp>.webp
 */
export async function compressAndUploadPortfolioImage(
  source: File | Blob | string,
  artisanId: string,
  suffix = ''
): Promise<string> {
  // Si c'est déjà une URL distante stockée (ex: lors d'une modification sans changer la photo)
  if (typeof source === 'string' && /^https?:\/\//i.test(source)) {
    return getFallbackPublicImageUrl(source);
  }

  let fileOrBlob: File | Blob;
  if (typeof source === 'string') {
    if (!source.trim()) return '';
    try {
      const response = await fetch(source);
      fileOrBlob = await response.blob();
    } catch {
      return source;
    }
  } else {
    fileOrBlob = source;
  }

  // 1. Compression automatique et silencieuse (WebP, max 0.4 Mo, 1200px, WebWorker)
  const compressedBlob = await compressImageSilently(fileOrBlob);

  // 2. Upload vers Supabase Storage bucket 'portfolios' -> artisan_ID/timestamp.webp
  if (supabase) {
    try {
      const cleanId = (artisanId || `id_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const folderName = cleanId.startsWith('artisan_') ? cleanId : `artisan_${cleanId}`;
      const uniqueSuffix = suffix ? `_${suffix}` : '';
      const filePath = `${folderName}/${Date.now()}${uniqueSuffix}.webp`;

      const { error: uploadError } = await supabase.storage
        .from('portfolios')
        .upload(filePath, compressedBlob, {
          contentType: 'image/webp',
          cacheControl: '31536000',
          upsert: true,
        });

      if (!uploadError) {
        const { data: publicUrlData } = supabase.storage
          .from('portfolios')
          .getPublicUrl(filePath);

        if (publicUrlData?.publicUrl) {
          return publicUrlData.publicUrl;
        }
      }
    } catch {
      // En cas d'indisponibilité réseau/bucket, repli transparent sur la version déjà compressée (< 400 Ko)
    }
  }

  // Repli sûr : retourne le Data URL compressé WebP (déjà ultra léger) pour ne jamais bloquer l'artisan
  return await blobToDataUrl(compressedBlob);
}

/**
 * Retourne l'URL transformée Supabase pour un affichage rapide du portfolio :
 * .../storage/v1/render/image/public/portfolios/nom-photo.webp?width=800&quality=75&format=webp
 */
export function getOptimizedPortfolioUrl(
  url: string,
  width = 800,
  quality = 75
): string {
  if (!url || typeof url !== 'string') return '';

  if (url.includes('/storage/v1/object/public/')) {
    const cleanBase = url.split('?')[0];
    const renderUrl = cleanBase.replace(
      '/storage/v1/object/public/',
      '/storage/v1/render/image/public/'
    );
    return `${renderUrl}?width=${width}&quality=${quality}&format=webp`;
  }

  if (url.includes('/storage/v1/render/image/public/')) {
    const cleanBase = url.split('?')[0];
    return `${cleanBase}?width=${width}&quality=${quality}&format=webp`;
  }

  return url;
}

/**
 * Restaure l'URL publique directe /storage/v1/object/public/ si besoin
 */
export function getFallbackPublicImageUrl(url: string): string {
  if (!url || typeof url !== 'string') return '';
  if (url.includes('/storage/v1/render/image/public/')) {
    return url
      .split('?')[0]
      .replace('/storage/v1/render/image/public/', '/storage/v1/object/public/');
  }
  return url;
}

/**
 * Repli automatique transparent si la transformation d'image Supabase n'est pas activée sur le plan :
 * bascule une seule fois vers le fichier WebP déjà compressé dans /object/public/.
 */
export function handleOptimizedImageError(
  e: React.SyntheticEvent<HTMLImageElement>
): void {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === 'true') return;
  const currentSrc = img.src || '';
  if (currentSrc.includes('/storage/v1/render/image/public/')) {
    img.dataset.fallbackApplied = 'true';
    img.src = getFallbackPublicImageUrl(currentSrc);
  }
}
