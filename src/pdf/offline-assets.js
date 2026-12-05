import { createOfflineBinaryDataFactoryClass } from './cmap.js';
import { CMAPS, STANDARD_FONTS } from 'virtual:pdf-assets';

// pdf.js에 넘길 오프라인 자산 공급자(네트워크 없음, base64 → Uint8Array 지연 변환)
export const offlineBinaryDataFactoryClass = createOfflineBinaryDataFactoryClass({
  cmaps: CMAPS,
  standardFonts: STANDARD_FONTS,
});
