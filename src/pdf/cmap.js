// 오프라인 CMap/표준 글꼴 공급자 (pdf.js 6 BinaryDataFactory).
// 네트워크를 쓰지 않고 빌드에 인라인된 base64 자산만 돌려준다.

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * pdf.js getDocument({ BinaryDataFactory })가 요구하는 형태.
 * fetch({kind, filename}) → Uint8Array
 */
export class OfflineBinaryDataFactory {
  /**
   * @param {{cmaps?:Record<string,string>, standardFonts?:Record<string,string>, wasm?:Record<string,string>}} tables
   */
  constructor(tables = {}) {
    this.cmaps = tables.cmaps || {};
    this.standardFonts = tables.standardFonts || {};
    this.wasm = tables.wasm || {};
  }

  async fetch(data) {
    const { kind, filename } = data || {};
    const table =
      kind === 'cMapUrl' ? this.cmaps : kind === 'standardFontDataUrl' ? this.standardFonts : kind === 'wasmUrl' ? this.wasm : null;
    if (!table) throw new Error(`오프라인 자산 종류를 지원하지 않습니다: ${kind}`);
    const encoded = table[filename];
    if (!encoded) throw new Error(`오프라인 자산이 없습니다: ${kind}/${filename}`);
    return base64ToBytes(encoded);
  }
}

/** 테스트·빌드 공용: 자산 이름을 담은 기본 목록 */
export const KOREAN_CMAP_FILES = [
  'Adobe-Korea1-0.bcmap',
  'Adobe-Korea1-1.bcmap',
  'Adobe-Korea1-2.bcmap',
  'Adobe-Korea1-UCS2.bcmap',
  'KSC-EUC-H.bcmap',
  'KSC-EUC-V.bcmap',
  'KSC-H.bcmap',
  'KSC-V.bcmap',
  'KSC-Johab-H.bcmap',
  'KSC-Johab-V.bcmap',
  'KSCms-UHC-H.bcmap',
  'KSCms-UHC-HW-H.bcmap',
  'KSCms-UHC-HW-V.bcmap',
  'KSCms-UHC-V.bcmap',
  'KSCpc-EUC-H.bcmap',
  'KSCpc-EUC-V.bcmap',
  'UniKS-UCS2-H.bcmap',
  'UniKS-UCS2-V.bcmap',
  'UniKS-UTF16-H.bcmap',
  'UniKS-UTF16-V.bcmap',
  'UniKS-UTF32-H.bcmap',
  'UniKS-UTF32-V.bcmap',
  'UniKS-UTF8-H.bcmap',
  'UniKS-UTF8-V.bcmap',
];

export const STANDARD_FONT_FILES = [
  'FoxitDingbats.pfb',
  'FoxitFixed.pfb',
  'FoxitFixedBold.pfb',
  'FoxitFixedBoldItalic.pfb',
  'FoxitFixedItalic.pfb',
  'FoxitSerif.pfb',
  'FoxitSerifBold.pfb',
  'FoxitSerifBoldItalic.pfb',
  'FoxitSerifItalic.pfb',
  'FoxitSymbol.pfb',
  'LiberationSans-Bold.ttf',
  'LiberationSans-BoldItalic.ttf',
  'LiberationSans-Italic.ttf',
  'LiberationSans-Regular.ttf',
];

/** 브라우저 번들용: 빌드가 virtual:pdf-assets 로 치환한다. */
export function createOfflineBinaryDataFactory(tables) {
  return new OfflineBinaryDataFactory(tables);
}

/**
 * pdf.js getDocument({ BinaryDataFactory })는 인스턴스가 아니라 생성자(class)를 받는다.
 * pdf.js가 넘기는 URL 옵션은 무시하고 인라인 표를 쓰는 서브클래스를 만든다.
 */
export function createOfflineBinaryDataFactoryClass(tables) {
  return class OfflineBinaryDataFactoryClass extends OfflineBinaryDataFactory {
    constructor() {
      super(tables);
    }
  };
}
