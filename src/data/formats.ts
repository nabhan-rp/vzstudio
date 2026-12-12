import type {
  CommonConversionPair,
  ExecutionTier,
  FileFormatSpec,
  FormatCategory,
} from '../types/converter';

interface CompactFormatSeed {
  ext: string;
  label?: string;
  mime?: string;
  idDesc?: string;
  enDesc?: string;
  ocr?: boolean;
  output?: boolean;
}

function buildCategoryFormats(
  category: FormatCategory,
  defaultMimePrefix: string,
  defaultIdDesc: string,
  defaultEnDesc: string,
  seeds: Array<string | CompactFormatSeed>
): FileFormatSpec[] {
  return seeds.map((entry) => {
    if (typeof entry === 'string') {
      const upper = entry.toUpperCase();
      return {
        ext: entry,
        label: `${upper} (.${entry})`,
        mimeType: `${defaultMimePrefix}/${entry.replace(/\./g, '-')}`,
        category,
        description: {
          id: `${defaultIdDesc} (.${entry})`,
          en: `${defaultEnDesc} (.${entry})`,
        },
        supportsInput: true,
        supportsOutput: true,
      };
    }
    const upper = entry.ext.toUpperCase();
    return {
      ext: entry.ext,
      label: entry.label || `${upper} (.${entry.ext})`,
      mimeType: entry.mime || `${defaultMimePrefix}/${entry.ext.replace(/\./g, '-')}`,
      category,
      description: {
        id: entry.idDesc || `${defaultIdDesc} (.${entry.ext})`,
        en: entry.enDesc || `${defaultEnDesc} (.${entry.ext})`,
      },
      supportsInput: true,
      supportsOutput: entry.output ?? true,
      supportsOcr: entry.ocr,
    };
  });
}

// ── 1. Documents (33 formats including Adobe InDesign, FrameMaker, Acrobat Forms & Video XML) ──
export const DOCUMENT_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'document',
  'application',
  'Format dokumen teks & publikasi',
  'Text & publishing document format',
  [
    { ext: 'abw', label: 'AbiWord (.abw)', mime: 'application/x-abiword' },
    { ext: 'aepx', label: 'Adobe After Effects XML (.aepx)', mime: 'application/xml', idDesc: 'Proyek XML Adobe After Effects (ekstrak komposisi & layer lokal)', enDesc: 'Adobe After Effects XML project (local comp & layer extraction)' },
    { ext: 'djvu', label: 'DjVu (.djvu)', mime: 'image/vnd.djvu', ocr: true, idDesc: 'Dokumen pindaian DjVu (mendukung OCR)', enDesc: 'DjVu scanned document (OCR supported)' },
    { ext: 'doc', label: 'Word 97-2003 (.doc)', mime: 'application/msword' },
    { ext: 'docm', label: 'Word Macro (.docm)', mime: 'application/vnd.ms-word.document.macroEnabled.12' },
    { ext: 'docx', label: 'Word (.docx)', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', idDesc: 'Dokumen Microsoft Word OOXML', enDesc: 'Microsoft Word OOXML document' },
    { ext: 'dot', label: 'Word Template (.dot)', mime: 'application/msword' },
    { ext: 'dotx', label: 'Word Template (.dotx)', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template' },
    { ext: 'fdf', label: 'Adobe Acrobat FDF (.fdf)', mime: 'application/vnd.fdf', idDesc: 'Data formulir Adobe Acrobat FDF (ekspor ke VZ Forms/JSON/MD)', enDesc: 'Adobe Acrobat FDF form data (export to VZ Forms/JSON/MD)' },
    { ext: 'fm', label: 'Adobe FrameMaker (.fm)', mime: 'application/vnd.framemaker', idDesc: 'Dokumen publikasi teknis Adobe FrameMaker', enDesc: 'Adobe FrameMaker technical publishing document' },
    { ext: 'html', label: 'HTML (.html)', mime: 'text/html', idDesc: 'Halaman web HTML5 mandiri', enDesc: 'Standalone HTML5 web document' },
    { ext: 'hwp', label: 'Hancom HWP (.hwp)', mime: 'application/x-hwp' },
    { ext: 'hwpx', label: 'Hancom HWPX (.hwpx)', mime: 'application/hwp+zip' },
    { ext: 'idml', label: 'Adobe InDesign Markup (.idml)', mime: 'application/vnd.adobe.indesign-idml-package', idDesc: 'Paket XML Adobe InDesign IDML (ekstrak cerita lokal browser)', enDesc: 'Adobe InDesign IDML XML package (local browser extraction)' },
    { ext: 'indd', label: 'Adobe InDesign (.indd)', mime: 'application/x-indesign', idDesc: 'Tata letak publikasi Adobe InDesign', enDesc: 'Adobe InDesign desktop publishing layout' },
    { ext: 'indt', label: 'Adobe InDesign Template (.indt)', mime: 'application/x-indesign', idDesc: 'Templat publikasi Adobe InDesign', enDesc: 'Adobe InDesign publication template' },
    { ext: 'lwp', label: 'Lotus Word Pro (.lwp)', mime: 'application/vnd.lotus-wordpro' },
    { ext: 'md', label: 'Markdown (.md)', mime: 'text/markdown', idDesc: 'Dokumen teks terstruktur Markdown', enDesc: 'Structured Markdown text document' },
    { ext: 'mif', label: 'Adobe FrameMaker MIF (.mif)', mime: 'application/vnd.mif', idDesc: 'Maker Interchange Format Adobe FrameMaker (lokal browser)', enDesc: 'Adobe FrameMaker Maker Interchange Format (local browser)' },
    { ext: 'odt', label: 'OpenDocument (.odt)', mime: 'application/vnd.oasis.opendocument.text', idDesc: 'Dokumen standar terbuka LibreOffice Writer', enDesc: 'OpenDocument text format (LibreOffice)' },
    { ext: 'pages', label: 'Apple Pages (.pages)', mime: 'application/vnd.apple.pages' },
    { ext: 'pdf', label: 'PDF (.pdf)', mime: 'application/pdf', ocr: true, idDesc: 'Portable Document Format (mendukung OCR 2-Mode & PDF Studio)', enDesc: 'Portable Document Format (2-Mode OCR & PDF Studio supported)' },
    { ext: 'prproj', label: 'Adobe Premiere Pro (.prproj)', mime: 'application/vnd.adobe.premiere', idDesc: 'Proyek linimasa Adobe Premiere Pro (ekstrak sekuens & klip lokal)', enDesc: 'Adobe Premiere Pro project timeline (local sequence & clip report)' },
    { ext: 'rst', label: 'reStructuredText (.rst)', mime: 'text/x-rst' },
    { ext: 'rtf', label: 'Rich Text (.rtf)', mime: 'application/rtf', idDesc: 'Dokumen Rich Text Format lintas platform', enDesc: 'Cross-platform Rich Text document' },
    { ext: 'sdw', label: 'StarWriter (.sdw)', mime: 'application/vnd.stardivision.writer' },
    { ext: 'tex', label: 'LaTeX (.tex)', mime: 'application/x-tex' },
    { ext: 'txt', label: 'Plain Text (.txt)', mime: 'text/plain', idDesc: 'Teks polos UTF-8 universal', enDesc: 'Universal UTF-8 plain text' },
    { ext: 'wpd', label: 'WordPerfect (.wpd)', mime: 'application/vnd.wordperfect' },
    { ext: 'wps', label: 'WPS Writer (.wps)', mime: 'application/vnd.ms-works' },
    { ext: 'xfdf', label: 'Adobe Acrobat XFDF (.xfdf)', mime: 'application/vnd.adobe.xfdf', idDesc: 'Data formulir XML Adobe Acrobat XFDF (ekspor ke VZ Forms/JSON/CSV)', enDesc: 'Adobe Acrobat XFDF XML form data (export to VZ Forms/JSON/CSV)' },
    { ext: 'xmp', label: 'Adobe XMP Sidecar (.xmp)', mime: 'application/rdf+xml', idDesc: 'Metadata RDF sidecar Adobe Lightroom/Photoshop/Premiere', enDesc: 'Adobe XMP RDF metadata sidecar (Lightroom/Photoshop/Premiere)' },
    { ext: 'zabw', label: 'Compressed AbiWord (.zabw)', mime: 'application/x-abiword' },
  ]
);

// ── 2. Images (62 formats including Camera RAW, Adobe Swatches/Brushes/LUT & Corel Paint) ──
export const IMAGE_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'image',
  'image',
  'Format gambar raster / kamera RAW / aset desain (mendukung OCR)',
  'Raster image / camera RAW / design asset format (OCR supported)',
  [
    { ext: '3fr', label: 'Hasselblad RAW (.3fr)', ocr: true },
    { ext: 'abr', label: 'Adobe Photoshop Brush (.abr)', mime: 'application/octet-stream', ocr: false, idDesc: 'Pustaka kuas Adobe Photoshop (inspeksi metadata & lembar pratinjau)', enDesc: 'Adobe Photoshop brush library (metadata inspection & preview sheet)' },
    { ext: 'aco', label: 'Adobe Color Swatch (.aco)', mime: 'application/octet-stream', ocr: false, idDesc: 'Palet warna Photoshop ACO (ekspor SVG/PDF/HTML/JSON/CSV lokal)', enDesc: 'Adobe Photoshop ACO color swatch (local SVG/PDF/HTML/JSON/CSV export)' },
    { ext: 'act', label: 'Adobe Color Table (.act)', mime: 'application/octet-stream', ocr: false, idDesc: 'Tabel 256 warna Adobe Color Table (ekspor palet lokal)', enDesc: 'Adobe 256-color table palette (local swatch sheet export)' },
    { ext: 'apng', label: 'APNG (.apng)', mime: 'image/apng', ocr: true, idDesc: 'Animasi PNG lossless dengan kanal transparansi', enDesc: 'Lossless animated PNG with alpha transparency' },
    { ext: 'arw', label: 'Sony Alpha RAW (.arw)', ocr: true },
    { ext: 'ase', label: 'Adobe Swatch Exchange (.ase)', mime: 'application/octet-stream', ocr: false, idDesc: 'Pertukaran palet warna Adobe ASE RGB/CMYK/LAB (ekspor lokal)', enDesc: 'Adobe Swatch Exchange RGB/CMYK/LAB palette (local export)' },
    { ext: 'avif', label: 'AVIF (.avif)', mime: 'image/avif', ocr: true, idDesc: 'Kompresi gambar modern berbasis AV1', enDesc: 'Next-gen AV1 image format' },
    { ext: 'bmp', label: 'BMP (.bmp)', mime: 'image/bmp', ocr: true },
    { ext: 'cpt', label: 'Corel Photo-Paint (.cpt)', mime: 'image/x-corelphotopaint', ocr: true, idDesc: 'Gambar raster multi-lapisan Corel Photo-Paint', enDesc: 'Corel Photo-Paint multi-layer raster image' },
    { ext: 'cr2', label: 'Canon RAW 2 (.cr2)', ocr: true },
    { ext: 'cr3', label: 'Canon RAW 3 (.cr3)', ocr: true },
    { ext: 'crw', label: 'Canon RAW (.crw)', ocr: true },
    { ext: 'cube', label: 'Adobe / Iridas 3D LUT (.cube)', mime: 'text/plain', ocr: false, idDesc: 'Tabel gradasi warna 3D LUT Adobe Premiere/Photoshop (ekspor palet lokal)', enDesc: 'Adobe/Iridas 3D LUT color grading table (local palette preview)' },
    { ext: 'dcr', label: 'Kodak RAW (.dcr)', ocr: true },
    { ext: 'dng', label: 'Adobe Digital Negative (.dng)', ocr: true },
    { ext: 'eps', label: 'Encapsulated PostScript (.eps)', mime: 'application/postscript', ocr: true },
    { ext: 'erf', label: 'Epson RAW (.erf)', ocr: true },
    { ext: 'gif', label: 'GIF (.gif)', mime: 'image/gif', ocr: true },
    { ext: 'grd', label: 'Adobe Photoshop Gradient (.grd)', mime: 'application/octet-stream', ocr: false, idDesc: 'Gradien warna Adobe Photoshop GRD (inspeksi & lembar SVG/PDF)', enDesc: 'Adobe Photoshop GRD gradient asset (inspection & SVG/PDF sheet)' },
    { ext: 'heic', label: 'HEIC (.heic)', mime: 'image/heic', ocr: true, idDesc: 'Foto efisien iPhone/Apple HEIF', enDesc: 'High-efficiency Apple HEIC photo' },
    { ext: 'heif', label: 'HEIF (.heif)', mime: 'image/heif', ocr: true },
    { ext: 'icns', label: 'macOS Icon (.icns)', ocr: false },
    { ext: 'ico', label: 'Favicon (.ico)', mime: 'image/x-icon', ocr: false },
    { ext: 'iiq', label: 'Phase One RAW (.iiq)', ocr: true },
    { ext: 'j2k', label: 'JPEG 2000 (.j2k)', ocr: true },
    { ext: 'jfif', label: 'JFIF (.jfif)', mime: 'image/jpeg', ocr: true },
    { ext: 'jp2', label: 'JPEG 2000 (.jp2)', mime: 'image/jp2', ocr: true },
    { ext: 'jpe', label: 'JPEG (.jpe)', mime: 'image/jpeg', ocr: true },
    { ext: 'jpeg', label: 'JPEG (.jpeg)', mime: 'image/jpeg', ocr: true },
    { ext: 'jpf', label: 'JPEG 2000 Extended (.jpf)', ocr: true },
    { ext: 'jpg', label: 'JPG (.jpg)', mime: 'image/jpeg', ocr: true, idDesc: 'Foto terkompresi universal kompatibel penuh', enDesc: 'Universal compressed photo format' },
    { ext: 'jxl', label: 'JPEG XL (.jxl)', mime: 'image/jxl', ocr: true },
    { ext: 'kdc', label: 'Kodak DC RAW (.kdc)', ocr: true },
    { ext: 'mos', label: 'Leaf RAW (.mos)', ocr: true },
    { ext: 'mrw', label: 'Minolta RAW (.mrw)', ocr: true },
    { ext: 'nef', label: 'Nikon RAW (.nef)', ocr: true },
    { ext: 'odd', label: 'OpenDocument Drawing (.odd)', ocr: true },
    { ext: 'odg', label: 'OpenDocument Graphics (.odg)', mime: 'application/vnd.oasis.opendocument.graphics', ocr: true },
    { ext: 'orf', label: 'Olympus RAW (.orf)', ocr: true },
    { ext: 'pcd', label: 'Kodak Photo CD (.pcd)', ocr: true },
    { ext: 'pcx', label: 'PCX Bitmap (.pcx)', ocr: true },
    { ext: 'pef', label: 'Pentax RAW (.pef)', ocr: true },
    { ext: 'png', label: 'PNG (.png)', mime: 'image/png', ocr: true, idDesc: 'Gambar lossless dengan kanal transparansi', enDesc: 'Lossless raster image with alpha transparency' },
    { ext: 'ppm', label: 'Portable Pixmap (.ppm)', ocr: true },
    { ext: 'ps', label: 'PostScript (.ps)', mime: 'application/postscript', ocr: true },
    { ext: 'psb', label: 'Photoshop Large (.psb)', ocr: true },
    { ext: 'psd', label: 'Adobe Photoshop (.psd)', mime: 'image/vnd.adobe.photoshop', ocr: true },
    { ext: 'psp', label: 'Corel PaintShop Pro (.psp)', mime: 'image/x-paintshoppro', ocr: true, idDesc: 'Kanvas gambar Corel PaintShop Pro', enDesc: 'Corel PaintShop Pro image canvas' },
    { ext: 'pspimage', label: 'Corel PaintShop Pro Image (.pspimage)', mime: 'image/x-paintshoppro', ocr: true, idDesc: 'Berkas proyek gambar modern Corel PaintShop Pro', enDesc: 'Modern Corel PaintShop Pro project image' },
    { ext: 'pub', label: 'Microsoft Publisher (.pub)', mime: 'application/x-mspublisher', ocr: true },
    { ext: 'raf', label: 'Fujifilm RAW (.raf)', ocr: true },
    { ext: 'raw', label: 'Camera RAW (.raw)', ocr: true },
    { ext: 'rif', label: 'Corel Painter RIFF (.rif)', mime: 'image/x-corel-painter', ocr: true, idDesc: 'Kanvas lukisan digital Corel Painter RIFF', enDesc: 'Corel Painter RIFF digital painting canvas' },
    { ext: 'rw2', label: 'Panasonic RAW (.rw2)', ocr: true },
    { ext: 'tga', label: 'Truevision TGA (.tga)', ocr: true },
    { ext: 'tif', label: 'TIFF (.tif)', mime: 'image/tiff', ocr: true },
    { ext: 'tiff', label: 'TIFF (.tiff)', mime: 'image/tiff', ocr: true, idDesc: 'Gambar pindaian resolusi tinggi & cetak', enDesc: 'High-resolution print & scan image' },
    { ext: 'webp', label: 'WebP (.webp)', mime: 'image/webp', ocr: true, idDesc: 'Format gambar web modern berukuran ringkas', enDesc: 'Compact modern web image format' },
    { ext: 'x3f', label: 'Sigma RAW (.x3f)', ocr: true },
    { ext: 'xcf', label: 'GIMP Canvas (.xcf)', ocr: true },
    { ext: 'xps', label: 'OpenXPS (.xps)', mime: 'application/vnd.ms-xpsdocument', ocr: true },
  ]
);

// ── 3. Video (29 formats including Adobe Flash F4V) ─────────────────────────
export const VIDEO_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'video',
  'video',
  'Format video produksi & pemutaran web (FFmpeg Media Worker)',
  'Production & web playback video format (FFmpeg Media Worker)',
  [
    '3g2', '3gp', '3gpp', 'avi', 'cavs', 'dv', 'dvr',
    { ext: 'f4v', label: 'Adobe Flash MP4 (.f4v)', mime: 'video/x-f4v', idDesc: 'Kontainer video Adobe Flash MP4/H.264', enDesc: 'Adobe Flash MP4/H.264 video container' },
    'flv', 'm2ts', 'm4v',
    'mkv', 'mod', 'mov',
    { ext: 'mp4', label: 'MP4 Video (.mp4)', mime: 'video/mp4', idDesc: 'Video H.264/AAC universal untuk web & perangkat', enDesc: 'Universal H.264/AAC web & device video' },
    'mpeg', 'mpg', 'mts', 'mxf', 'ogg', 'ogv', 'rm', 'rmvb', 'swf', 'ts', 'vob',
    { ext: 'webm', label: 'WebM Video (.webm)', mime: 'video/webm', idDesc: 'Video web terbuka VP9/AV1 ringan', enDesc: 'Open VP9/AV1 web video container' },
    'wmv', 'wtv',
  ]
);

// ── 4. Audio (21 CloudConvert formats) ──────────────────────────────────────
export const AUDIO_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'audio',
  'audio',
  'Format audio (WAV lokal browser · kompresi penuh via FFmpeg)',
  'Audio format (local browser WAV · full transcoding via FFmpeg)',
  [
    'aac', 'ac3', 'aif', 'aifc', 'aiff', 'amr', 'au', 'caf', 'dss',
    { ext: 'flac', label: 'FLAC Lossless (.flac)', mime: 'audio/flac', idDesc: 'Audio lossless kualitas studio', enDesc: 'Studio-grade lossless audio' },
    'm4a', 'm4b',
    { ext: 'm4r', label: 'iPhone Ringtone (.m4r)', mime: 'audio/mp4', idDesc: 'Nada dering AAC M4R perangkat Apple', enDesc: 'Apple AAC M4R ringtone audio' },
    { ext: 'mka', label: 'Matroska Audio (.mka)', mime: 'audio/x-matroska', idDesc: 'Kontainer audio Matroska multi-trek', enDesc: 'Multi-track Matroska audio container' },
    { ext: 'mp3', label: 'MP3 Audio (.mp3)', mime: 'audio/mpeg', idDesc: 'Audio terkompresi paling kompatibel', enDesc: 'Most widely compatible compressed audio' },
    'oga', 'opus', 'sf2', 'sfark', 'voc',
    { ext: 'wav', label: 'WAV PCM (.wav)', mime: 'audio/wav', idDesc: 'Audio PCM 16-bit tanpa kompresi (konversi lokal browser)', enDesc: 'Uncompressed 16-bit PCM audio (local browser decode)' },
    'weba', 'wma',
  ]
);

// ── 5. Spreadsheets & Structured Data (13 formats including Corel Quattro Pro .qpw) ──
export const SPREADSHEET_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'spreadsheet',
  'application',
  'Format lembar kerja spreadsheet & data terstruktur',
  'Spreadsheet & structured tabular data format',
  [
    { ext: 'csv', label: 'CSV (.csv)', mime: 'text/csv', idDesc: 'Tabel teks dipisahkan koma (RFC 4180)', enDesc: 'Comma-separated tabular text (RFC 4180)' },
    { ext: 'et', label: 'WPS Spreadsheets (.et)', mime: 'application/vnd.ms-excel' },
    { ext: 'numbers', label: 'Apple Numbers (.numbers)', mime: 'application/vnd.apple.numbers' },
    { ext: 'ods', label: 'OpenDocument Calc (.ods)', mime: 'application/vnd.oasis.opendocument.spreadsheet', idDesc: 'Spreadsheet standar terbuka LibreOffice Calc', enDesc: 'OpenDocument LibreOffice Calc workbook' },
    { ext: 'qpw', label: 'Corel Quattro Pro (.qpw)', mime: 'application/x-quattropro', idDesc: 'Buku kerja spreadsheet Corel WordPerfect Office Quattro Pro', enDesc: 'Corel WordPerfect Office Quattro Pro spreadsheet workbook' },
    { ext: 'sdc', label: 'StarCalc (.sdc)', mime: 'application/vnd.stardivision.calc' },
    { ext: 'xls', label: 'Excel 97-2003 (.xls)', mime: 'application/vnd.ms-excel' },
    { ext: 'xlsm', label: 'Excel Macro (.xlsm)', mime: 'application/vnd.ms-excel.sheet.macroEnabled.12' },
    { ext: 'xlsx', label: 'Excel (.xlsx)', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', idDesc: 'Spreadsheet Microsoft Excel OOXML', enDesc: 'Microsoft Excel OOXML workbook' },
    { ext: 'tsv', label: 'TSV (.tsv)', mime: 'text/tab-separated-values', idDesc: 'Tabel teks dipisahkan tab', enDesc: 'Tab-separated tabular text' },
    { ext: 'json', label: 'JSON / JSONL (.json)', mime: 'application/json', idDesc: 'JavaScript Object Notation terstruktur', enDesc: 'Structured JavaScript Object Notation' },
    { ext: 'yaml', label: 'YAML (.yaml)', mime: 'application/x-yaml', idDesc: 'Konfigurasi & data YAML mudah baca', enDesc: 'Human-readable YAML data' },
    { ext: 'xml', label: 'XML (.xml)', mime: 'application/xml', idDesc: 'Extensible Markup Language terstruktur', enDesc: 'Structured Extensible Markup Language' },
  ]
);

// ── 6. Presentations / Slides (12 formats including Corel Presentations .shw) ─
export const PRESENTATION_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'presentation',
  'application',
  'Dek presentasi slide (mendukung ekstraksi teks & OCR)',
  'Presentation slide deck (text extraction & OCR supported)',
  [
    { ext: 'dps', label: 'WPS Presentation (.dps)', ocr: true },
    { ext: 'key', label: 'Apple Keynote (.key)', mime: 'application/vnd.apple.keynote', ocr: true },
    { ext: 'odp', label: 'OpenDocument Impress (.odp)', mime: 'application/vnd.oasis.opendocument.presentation', ocr: true },
    { ext: 'pot', label: 'PowerPoint Template (.pot)', ocr: true },
    { ext: 'potx', label: 'PowerPoint Template (.potx)', ocr: true },
    { ext: 'pps', label: 'PowerPoint Show (.pps)', ocr: true },
    { ext: 'ppsx', label: 'PowerPoint Show (.ppsx)', ocr: true },
    { ext: 'ppt', label: 'PowerPoint 97-2003 (.ppt)', mime: 'application/vnd.ms-powerpoint', ocr: true },
    { ext: 'pptm', label: 'PowerPoint Macro (.pptm)', ocr: true },
    { ext: 'pptx', label: 'PowerPoint (.pptx)', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ocr: true, idDesc: 'Presentasi Microsoft PowerPoint OOXML (ekstrak slide lokal + OCR)', enDesc: 'Microsoft PowerPoint OOXML deck (local slide extraction + OCR)' },
    { ext: 'sda', label: 'StarDraw / Impress (.sda)', ocr: true },
    { ext: 'shw', label: 'Corel Presentations (.shw)', mime: 'application/x-corelpresentations', ocr: true, idDesc: 'Dek presentasi slide Corel WordPerfect Office Presentations', enDesc: 'Corel WordPerfect Office Presentations slide deck' },
  ]
);

// ── 7. E-books (22 CloudConvert formats) ────────────────────────────────────
export const EBOOK_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'ebook',
  'application',
  'Format buku elektronik & komik digital (Calibre / Edge)',
  'E-book & digital comic format (Calibre / Edge)',
  [
    'azw', 'azw3', 'azw4', 'cbc',
    { ext: 'cbr', label: 'Comic Book RAR (.cbr · Ekstrak Saja)', ocr: true, output: false, idDesc: 'Arsip komik RAR (hanya input/ekstrak; tidak mendukung output RAR)', enDesc: 'RAR comic archive (input/extract only; no RAR output)' },
    { ext: 'cbz', label: 'Comic Book ZIP (.cbz)', ocr: true },
    'chm',
    { ext: 'epub', label: 'EPUB (.epub)', mime: 'application/epub+zip', ocr: true, idDesc: 'Standar buku digital terbuka (ekstraksi lokal browser)', enDesc: 'Open e-book standard (local browser extraction)' },
    'fb2', 'htm', 'htmlz', 'lit', 'lrf',
    { ext: 'mobi', label: 'Kindle MOBI (.mobi)', mime: 'application/x-mobipocket-ebook' },
    'oeb', 'pdb', 'pml', 'prc', 'rb', 'snb', 'tcr', 'txtz',
  ]
);

// ── 8. Archives (45 formats including Zstandard, LZ4, Brotli & compound .tar.*) ─
export const ARCHIVE_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'archive',
  'application',
  'Arsip kompresi & bundel berkas (Anti Zip-Slip)',
  'Compressed archive & container bundle (Anti Zip-Slip)',
  [
    '7z', 'ace', 'alz', 'arc', 'arj',
    { ext: 'br', label: 'Brotli (.br)', mime: 'application/x-brotli', idDesc: 'Kompresi Brotli efisiensi tinggi untuk aset web & teks', enDesc: 'High-efficiency Brotli compressed stream' },
    'bz', 'bz2', 'cab', 'cpio', 'deb', 'dmg',
    'eml', 'gz', 'img', 'iso', 'jar', 'lha', 'lz',
    { ext: 'lz4', label: 'LZ4 (.lz4)', mime: 'application/x-lz4', idDesc: 'Kompresi super cepat LZ4 untuk berkas besar', enDesc: 'Ultra-fast LZ4 compressed archive' },
    'lzma', 'lzo',
    { ext: 'rar', label: 'RAR Archive (.rar · Ekstrak Saja)', mime: 'application/vnd.rar', output: false, idDesc: 'Ekstrak & konversi dari RAR (hanya input; output RAR tidak tersedia karena lisensi berbayar)', enDesc: 'Extract & convert from RAR (input-only; RAR output unavailable due to proprietary license)' },
    'rpm', 'rz', 'tar', 'tar.7z', 'tar.bz', 'tar.bz2', 'tar.gz',
    { ext: 'tar.lz4', label: 'TAR.LZ4 (.tar.lz4)', mime: 'application/x-lz4', idDesc: 'Arsip TAR terkompresi LZ4 super cepat', enDesc: 'Ultra-fast LZ4-compressed TAR archive' },
    'tar.lzo', 'tar.xz', 'tar.z',
    { ext: 'tar.zst', label: 'TAR.ZST (.tar.zst)', mime: 'application/zstd', idDesc: 'Arsip TAR modern dengan kompresi Zstandard rasio tinggi', enDesc: 'Modern Zstandard-compressed TAR archive' },
    'tbz', 'tbz2', 'tgz', 'tz', 'tzo',
    { ext: 'tzst', label: 'TZST (.tzst)', mime: 'application/zstd', idDesc: 'Singkatan arsip TAR terkompresi Zstandard (.tar.zst)', enDesc: 'Short extension for Zstandard-compressed TAR archive' },
    'xz', 'z',
    { ext: 'zip', label: 'ZIP Archive (.zip)', mime: 'application/zip', idDesc: 'Arsip kompresi DEFLATE standar PKZIP (lokal browser)', enDesc: 'Standard PKZIP DEFLATE archive (local browser)' },
    { ext: 'zst', label: 'Zstandard (.zst)', mime: 'application/zstd', idDesc: 'Kompresi Zstandard modern ultra-cepat & rasio padat', enDesc: 'Modern ultra-fast high-ratio Zstandard archive' },
  ]
);

// ── 9. Vector (19 formats including full Adobe Illustrator/XD/FXG & CorelDRAW Suite) ─
export const VECTOR_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'vector',
  'image',
  'Grafik vektor skalabel untuk cetak, UI/UX & web',
  'Scalable vector graphics for print, UI/UX & web',
  [
    { ext: 'ai', label: 'Adobe Illustrator (.ai)', mime: 'application/postscript' },
    { ext: 'ait', label: 'Adobe Illustrator Template (.ait)', mime: 'application/postscript', idDesc: 'Templat ilustrasi vektor Adobe Illustrator', enDesc: 'Adobe Illustrator vector template' },
    { ext: 'ccx', label: 'CorelDRAW Clipart (.ccx)', mime: 'application/vnd.corel-draw', idDesc: 'Arsip clipart vektor terkompresi CorelDRAW', enDesc: 'CorelDRAW compressed clipart vector exchange' },
    { ext: 'cdr', label: 'CorelDRAW (.cdr)', mime: 'application/vnd.corel-draw' },
    { ext: 'cdt', label: 'CorelDRAW Template (.cdt)', mime: 'application/vnd.corel-draw', idDesc: 'Templat dokumen vektor CorelDRAW', enDesc: 'CorelDRAW vector design template' },
    'cgm',
    { ext: 'cmx', label: 'Corel Metafile Exchange (.cmx)', mime: 'image/x-cmx', idDesc: 'Format pertukaran vektor lintas aplikasi Corel Suite', enDesc: 'Corel Suite cross-app vector metafile exchange' },
    { ext: 'csl', label: 'Corel Symbol Library (.csl)', mime: 'application/x-corel-symbol', idDesc: 'Pustaka simbol vektor CorelDRAW (inspeksi & ekspor)', enDesc: 'CorelDRAW vector symbol library (inspect & export)' },
    { ext: 'des', label: 'Corel DESIGNER (.des)', mime: 'application/vnd.corel-designer', idDesc: 'Ilustrasi teknis vektor Corel DESIGNER', enDesc: 'Corel DESIGNER technical vector illustration' },
    'emf',
    { ext: 'fxg', label: 'Adobe Flash XML Graphics (.fxg)', mime: 'application/xml', idDesc: 'Grafik vektor XML Adobe Illustrator/Flash (konversi SVG lokal)', enDesc: 'Adobe Illustrator/Flash XML vector graphics (local SVG export)' },
    'sk', 'sk1',
    { ext: 'svg', label: 'SVG (.svg)', mime: 'image/svg+xml', idDesc: 'Grafik vektor skalabel XML (konversi lokal browser)', enDesc: 'XML scalable vector graphics (local browser conversion)' },
    { ext: 'svgz', label: 'Compressed SVG (.svgz)', mime: 'image/svg+xml' },
    { ext: 'vsd', label: 'Microsoft Visio (.vsd)', mime: 'application/vnd.visio' },
    'wmf',
    { ext: 'wpg', label: 'Corel WordPerfect Graphic (.wpg)', mime: 'image/x-wpg', idDesc: 'Grafik vektor & clipart Corel WordPerfect Graphic', enDesc: 'Corel WordPerfect Graphic vector & clipart' },
    { ext: 'xd', label: 'Adobe XD (.xd)', mime: 'application/vnd.adobe.xd', idDesc: 'Paket desain antarmuka UI/UX Adobe XD (ekstrak artboard SVG/MD/JSON lokal)', enDesc: 'Adobe XD UI/UX design package (local SVG/MD/JSON artboard extraction)' },
  ]
);

// ── 10. CAD (3 CloudConvert formats) ────────────────────────────────────────
export const CAD_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'cad',
  'application',
  'Gambar teknik CAD 2D/3D',
  '2D/3D engineering CAD drawing',
  [
    { ext: 'dwf', label: 'Design Web Format (.dwf)', mime: 'model/vnd.dwf' },
    { ext: 'dwg', label: 'AutoCAD Drawing (.dwg)', mime: 'image/vnd.dwg' },
    { ext: 'dxf', label: 'Drawing Exchange Format (.dxf)', mime: 'image/vnd.dxf' },
  ]
);

// ── 11. Fonts (5 CloudConvert formats) ──────────────────────────────────────
export const FONT_FORMATS: FileFormatSpec[] = buildCategoryFormats(
  'font',
  'font',
  'Format fon web & tipografi desktop',
  'Web & desktop typography font format',
  [
    { ext: 'eot', label: 'Embedded OpenType (.eot)', mime: 'application/vnd.ms-fontobject' },
    { ext: 'otf', label: 'OpenType Font (.otf)', mime: 'font/otf' },
    { ext: 'ttf', label: 'TrueType Font (.ttf)', mime: 'font/ttf' },
    { ext: 'woff', label: 'Web Open Font (.woff)', mime: 'font/woff' },
    { ext: 'woff2', label: 'Web Open Font 2 (.woff2)', mime: 'font/woff2' },
  ]
);

// ── 12. VZ Native Ecosystem Packages (20 formats: 17 .vz* + .vzcite + .vzdesk + .vzbk) ─
export const VZ_NATIVE_FORMATS: FileFormatSpec[] = [
  { ext: 'vzdoc', label: 'VZ Docs (.vzdoc)', mimeType: 'application/vnd.vzdesk.doc+zip', category: 'vz_native', vzSubdomain: 'docs.vz.gay', description: { id: 'Paket dokumen pengolah kata VZ Open Package v2.0.0', en: 'VZ Docs Open Package v2.0.0 word processor container' }, supportsInput: true, supportsOutput: true },
  { ext: 'vzsheet', label: 'VZ Sheets (.vzsheet)', mimeType: 'application/vnd.vzdesk.sheet+zip', category: 'vz_native', vzSubdomain: 'sheets.vz.gay', description: { id: 'Buku kerja spreadsheet VZ Desk (sel, formula & gaya)', en: 'VZ Desk spreadsheet workbook container (cells, formulas & styles)' }, supportsInput: true, supportsOutput: true },
  { ext: 'vzslide', label: 'VZ Presentations (.vzslide)', mimeType: 'application/vnd.vzdesk.slide+zip', category: 'vz_native', vzSubdomain: 'presentations.vz.gay', description: { id: 'Dek presentasi multi-slide VZ Desk', en: 'VZ Desk multi-slide presentation deck' }, supportsInput: true, supportsOutput: false, supportsOcr: true },
  { ext: 'vzform', label: 'VZ Forms (.vzform)', mimeType: 'application/vnd.vzdesk.form+zip', category: 'vz_native', vzSubdomain: 'forms.vz.gay', description: { id: 'Skema formulir survei & rekap respons VZ Desk (forms.vz.gay)', en: 'VZ Desk survey form schema & response summary (forms.vz.gay)' }, supportsInput: true, supportsOutput: true },
  { ext: 'vzdiary', label: 'VZ Diary (.vzdiary)', mimeType: 'application/vnd.vzdesk.diary+zip', category: 'vz_native', vzSubdomain: 'diary.vz.gay', description: { id: 'Buku catatan & jurnal digital multi-entri VZ Desk', en: 'VZ Desk multi-entry digital journal container' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzpress', label: 'VZ Press (.vzpress)', mimeType: 'application/vnd.vzdesk.press+zip', category: 'vz_native', vzSubdomain: 'press.vz.gay', description: { id: 'Tata letak publikasi cetak A4 & buletin VZ Desk', en: 'VZ Desk A4 print layout & newsletter publication' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzflow', label: 'VZ Flowcharts (.vzflow)', mimeType: 'application/vnd.vzdesk.flow+zip', category: 'vz_native', vzSubdomain: 'flowcharts.vz.gay', description: { id: 'Diagram alir & arsitektur sistem VZ Desk', en: 'VZ Desk flowchart & system architecture diagram' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzdraw', label: 'VZ Draw (.vzdraw)', mimeType: 'application/vnd.vzdesk.draw+zip', category: 'vz_native', vzSubdomain: 'draw.vz.gay', description: { id: 'Kanvas ilustrasi vektor SVG portabel VZ Desk', en: 'VZ Desk portable SVG vector drawing canvas' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzcraft', label: 'VZ Craft 3D (.vzcraft)', mimeType: 'application/vnd.vzdesk.craft+zip', category: 'vz_native', vzSubdomain: 'craft.vz.gay', description: { id: 'Adegan pemodelan 3D parametrik VZ Desk', en: 'VZ Desk parametric 3D modeling scene' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzdesign', label: 'VZ Design (.vzdesign)', mimeType: 'application/vnd.vzdesk.design+zip', category: 'vz_native', vzSubdomain: 'design.vz.gay', description: { id: 'Kanvas desain grafis multi-lapisan VZ Desk', en: 'VZ Desk multi-layer graphic design canvas' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzmotion', label: 'VZ Motion (.vzmotion)', mimeType: 'application/vnd.vzdesk.motion+zip', category: 'vz_native', vzSubdomain: 'motion.vz.gay', description: { id: 'Linimasa animasi keyframe VZ Desk (siap render MP4/WebM/GIF)', en: 'VZ Desk keyframe motion timeline (MP4/WebM/GIF export)' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzmath', label: 'VZ Math (.vzmath)', mimeType: 'application/vnd.vzdesk.math+zip', category: 'vz_native', vzSubdomain: 'math.vz.gay', description: { id: 'Lembar kalkulasi ilmiah & grafik fungsi VZ Desk', en: 'VZ Desk scientific computation & plotting notebook' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzekon', label: 'VZ Ekonometrics (.vzekon)', mimeType: 'application/vnd.vzdesk.ekon+zip', category: 'vz_native', vzSubdomain: 'ekonometrics.vz.gay', description: { id: 'Dataset deret waktu & model regresi OLS VZ Desk', en: 'VZ Desk econometric time-series & OLS regression dataset' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzmetric', label: 'VZ Metrics (.vzmetric)', mimeType: 'application/vnd.vzdesk.metric+zip', category: 'vz_native', vzSubdomain: 'metrics.vz.gay', description: { id: 'Dasbor KPI & seri metrik analitik VZ Desk', en: 'VZ Desk KPI dashboard & analytics series' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzchat', label: 'VZ Chat (.vzchat)', mimeType: 'application/vnd.vzdesk.chat+zip', category: 'vz_native', vzSubdomain: 'chat.vz.gay', description: { id: 'Arsip percakapan tim terstruktur VZ Desk', en: 'VZ Desk structured team chat archive' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzgroup', label: 'VZ Groups (.vzgroup)', mimeType: 'application/vnd.vzdesk.group+zip', category: 'vz_native', vzSubdomain: 'groups.vz.gay', description: { id: 'Direktori grup kolaborasi & peran SSO VZ Desk', en: 'VZ Desk collaboration group & SSO directory' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzcontact', label: 'VZ Contacts (.vzcontact)', mimeType: 'application/vnd.vzdesk.contact+zip', category: 'vz_native', vzSubdomain: 'contacts.vz.gay', description: { id: 'Buku alamat & vCard terstruktur VZ Desk', en: 'VZ Desk structured address book & vCard package' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzcite', label: 'VZ Cite (.vzcite)', mimeType: 'application/vnd.vzdesk.cite+zip', category: 'vz_native', vzSubdomain: 'cite.vz.gay', description: { id: 'Pustaka referensi & sitasi akademik VZ Cite', en: 'VZ Cite academic citation & bibliography library' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzdesk', label: 'VZ Shortcut (.vzdesk)', mimeType: 'application/vnd.vzdesk.shortcut+json', category: 'vz_native', vzSubdomain: 'desk.vz.gay', description: { id: 'Pintasan cloud universal untuk 17 aplikasi VZ Desk', en: 'Universal cloud shortcut across all 17 VZ Desk apps' }, supportsInput: true, supportsOutput: false },
  { ext: 'vzbk', label: 'VZ Builder Backup (.vzbk)', mimeType: 'application/vnd.vzbuilder.backup+json', category: 'vz_native', vzSubdomain: 'builder.vz.gay', description: { id: 'Berkas cadangan situs terverifikasi SHA-256 dari VZ Builder', en: 'SHA-256 verified VZ Builder site backup file' }, supportsInput: true, supportsOutput: false },
];

export const ALL_FORMATS: FileFormatSpec[] = [
  ...DOCUMENT_FORMATS,
  ...IMAGE_FORMATS,
  ...VIDEO_FORMATS,
  ...AUDIO_FORMATS,
  ...SPREADSHEET_FORMATS,
  ...PRESENTATION_FORMATS,
  ...EBOOK_FORMATS,
  ...ARCHIVE_FORMATS,
  ...VECTOR_FORMATS,
  ...CAD_FORMATS,
  ...FONT_FORMATS,
  ...VZ_NATIVE_FORMATS,
];

const FORMAT_MAP = new Map<string, FileFormatSpec>(ALL_FORMATS.map((f) => [f.ext, f]));

const COMPOUND_EXTENSIONS = [
  'tar.bz2',
  'tar.zst',
  'tar.lz4',
  'tar.gz',
  'tar.xz',
  'tar.7z',
  'tar.bz',
  'tar.lzo',
  'tar.z',
];

export function normalizeExtension(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/^\./, '');
  if (cleaned === 'markdown') return 'md';
  if (cleaned === 'yml') return 'yaml';
  if (cleaned === 'jsonl' || cleaned === 'jsonl.txt') return 'json';
  return cleaned;
}

export function detectFormatFromFileName(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.jsonl.txt')) return 'json';
  for (const compound of COMPOUND_EXTENSIONS) {
    if (lower.endsWith(`.${compound}`)) return compound;
  }
  const dotIndex = lower.lastIndexOf('.');
  if (dotIndex === -1) return 'txt';
  return normalizeExtension(lower.slice(dotIndex + 1));
}

export function getFormatSpec(ext: string): FileFormatSpec | undefined {
  return FORMAT_MAP.get(normalizeExtension(ext));
}

export function supportsOcrForFormat(extRaw: string): boolean {
  const ext = normalizeExtension(extRaw);
  const spec = getFormatSpec(ext);
  if (!spec) return false;
  if (spec.supportsOcr) return true;
  return spec.category === 'presentation' || spec.category === 'image' || ext === 'pdf' || ext === 'djvu';
}

export function getSupportedTargets(sourceExtRaw: string): string[] {
  const ext = normalizeExtension(sourceExtRaw);
  const spec = getFormatSpec(ext);
  if (!spec) return ['pdf', 'txt', 'zip'];

  switch (spec.category) {
    case 'document': {
      return [
        'pdf',
        'docx',
        'odt',
        'doc',
        'rtf',
        'html',
        'md',
        'txt',
        'rst',
        'tex',
        'abw',
        'djvu',
        'epub',
        'png',
        'jpg',
        'jpeg',
        'webp',
        'vzdoc',
        ...(ext === 'pdf' || ext === 'xfdf' || ext === 'fdf' ? ['vzform', 'json', 'csv'] : []),
        ...(ext === 'xmp' || ext === 'prproj' || ext === 'aepx' || ext === 'idml' || ext === 'mif' ? ['json', 'csv'] : []),
        'zip',
      ].filter((t, i, arr) => t !== ext && arr.indexOf(t) === i);
    }
    case 'spreadsheet': {
      return [
        'xlsx',
        'csv',
        'ods',
        'xls',
        'tsv',
        'json',
        'yaml',
        'xml',
        'html',
        'md',
        'txt',
        'pdf',
        'vzsheet',
        'zip',
      ].filter((t) => t !== ext);
    }
    case 'presentation': {
      return [
        'pdf',
        'pptx',
        'odp',
        'ppt',
        'ppsx',
        'html',
        'md',
        'txt',
        'docx',
        'png',
        'jpg',
        'jpeg',
        'webp',
        'vzdoc',
        'zip',
      ].filter((t) => t !== ext);
    }
    case 'image': {
      return [
        'webp',
        'png',
        'jpg',
        'jpeg',
        'avif',
        'apng',
        'jxl',
        'tiff',
        'tif',
        'bmp',
        'gif',
        'ico',
        'icns',
        'psd',
        'tga',
        'eps',
        'ps',
        'svg',
        'pdf',
        'txt',
        'md',
        'docx',
        ...(['ase', 'aco', 'act', 'grd', 'abr', 'cube'].includes(ext) ? ['json', 'csv', 'html'] : []),
        'zip',
      ].filter((t, i, arr) => t !== ext && arr.indexOf(t) === i);
    }
    case 'vector': {
      return [
        'svg',
        'svgz',
        'pdf',
        'png',
        'webp',
        'jpg',
        'jpeg',
        'eps',
        'ps',
        'emf',
        'wmf',
        'dxf',
        'ico',
        ...(['xd', 'fxg', 'csl'].includes(ext) ? ['md', 'json', 'html', 'txt'] : []),
        'zip',
      ].filter((t, i, arr) => t !== ext && arr.indexOf(t) === i);
    }
    case 'ebook': {
      return [
        'epub',
        'pdf',
        'mobi',
        'azw3',
        'fb2',
        'htmlz',
        'txtz',
        'lit',
        'lrf',
        'pdb',
        'rtf',
        'docx',
        'html',
        'md',
        'txt',
        'zip',
      ].filter((t) => t !== ext);
    }
    case 'archive': {
      // RAR is strictly input-only (never offered as output target due to proprietary WinRAR license)
      return [
        'zip',
        '7z',
        'tar.zst',
        'zst',
        'tzst',
        'tar.gz',
        'tar.xz',
        'tar.bz2',
        'tar.lz4',
        'lz4',
        'br',
        'tar',
        'tgz',
        'tbz2',
        'gz',
        'xz',
        'bz2',
        'json',
        'txt',
        'html',
      ].filter((t) => t !== ext && t !== 'rar');
    }
    case 'video': {
      return [
        'mp4',
        'webm',
        'mkv',
        'mov',
        'avi',
        'flv',
        'ts',
        'wmv',
        'm4v',
        '3gp',
        'mpg',
        'mpeg',
        'ogv',
        'gif',
        'webp',
        'png',
        'mp3',
        'wav',
        'flac',
        'm4a',
        'aac',
        'opus',
      ].filter((t) => t !== ext);
    }
    case 'audio': {
      return [
        'mp3',
        'wav',
        'flac',
        'm4a',
        'm4r',
        'mka',
        'aac',
        'opus',
        'oga',
        'aiff',
        'wma',
        'ac3',
        'amr',
        'caf',
        'au',
        'voc',
        'zip',
      ].filter((t) => t !== ext);
    }
    case 'cad': {
      return ['dxf', 'pdf', 'svg', 'png', 'webp', 'jpg', 'jpeg', 'eps', 'dwg', 'zip'].filter((t) => t !== ext);
    }
    case 'font': {
      return ['woff2', 'woff', 'ttf', 'otf', 'eot', 'zip'].filter((t) => t !== ext);
    }
    case 'vz_native': {
      if (ext === 'vzsheet' || ext === 'vzekon' || ext === 'vzmetric' || ext === 'vzcontact' || ext === 'vzgroup') {
        return ['xlsx', 'ods', 'csv', 'tsv', 'json', 'yaml', 'xml', 'html', 'md', 'pdf', 'docx', 'txt', 'zip'];
      }
      if (ext === 'vzmotion') {
        return ['mp4', 'webm', 'gif', 'mov', 'mkv', 'mp3', 'wav', 'xlsx', 'csv', 'md', 'pdf', 'json', 'zip'];
      }
      if (ext === 'vzbk') {
        return ['zip', 'tar.zst', 'tar.gz', '7z', 'json', 'html', 'md', 'txt'];
      }
      if (ext === 'vzdraw' || ext === 'vzdesign' || ext === 'vzflow') {
        return ['svg', 'png', 'webp', 'jpg', 'jpeg', 'pdf', 'json', 'html', 'md', 'zip'];
      }
      if (ext === 'vzcite' || ext === 'vzmath' || ext === 'vzform' || ext === 'vzchat' || ext === 'vzcraft') {
        return ['pdf', 'docx', 'odt', 'rtf', 'html', 'md', 'txt', 'epub', 'xlsx', 'csv', 'json', 'zip'].filter(
          (t) => t !== ext
        );
      }
      return ['pdf', 'docx', 'odt', 'rtf', 'html', 'md', 'txt', 'epub', 'json', 'zip'].filter((t) => t !== ext);
    }
    default:
      return ['pdf', 'txt', 'zip'];
  }
}

export interface GroupedTargetFormats {
  category: FormatCategory;
  extensions: string[];
}

export function getGroupedSupportedTargets(sourceExtRaw: string): GroupedTargetFormats[] {
  const targets = getSupportedTargets(sourceExtRaw);
  const byCategory = new Map<FormatCategory, string[]>();
  for (const tgt of targets) {
    const spec = getFormatSpec(tgt);
    const cat: FormatCategory = spec?.category || 'document';
    const list = byCategory.get(cat) || [];
    list.push(tgt);
    byCategory.set(cat, list);
  }
  return Array.from(byCategory.entries()).map(([category, extensions]) => ({
    category,
    extensions,
  }));
}

export const LOCAL_BROWSER_IMAGE_INPUTS = new Set(['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'avif', 'apng', 'bmp', 'gif', 'ico', 'svg']);
export const LOCAL_BROWSER_IMAGE_OUTPUTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'ico', 'svg', 'pdf', 'txt', 'md', 'docx', 'zip']);
export const LOCAL_BROWSER_DOC_INPUTS = new Set(['md', 'html', 'htm', 'txt', 'rtf', 'docx', 'odt', 'pdf', 'idml', 'mif', 'xmp', 'xfdf', 'fdf', 'prproj', 'aepx']);
export const LOCAL_BROWSER_DOC_OUTPUTS = new Set(['md', 'txt', 'html', 'rtf', 'docx', 'odt', 'vzdoc', 'pdf', 'epub']);
export const LOCAL_BROWSER_ADOBE_ASSET_INPUTS = new Set(['ase', 'aco', 'act', 'grd', 'abr', 'cube', 'xd', 'fxg', 'csl']);
export const LOCAL_BROWSER_ADOBE_ASSET_OUTPUTS = new Set(['svg', 'html', 'md', 'txt', 'json', 'csv', 'pdf', 'zip']);
export const LOCAL_BROWSER_DATA_INPUTS = new Set(['csv', 'tsv', 'json', 'yaml', 'xml', 'xlsx', 'ods']);
export const LOCAL_BROWSER_DATA_OUTPUTS = new Set(['xlsx', 'ods', 'csv', 'tsv', 'json', 'yaml', 'xml', 'html', 'md', 'pdf', 'vzsheet']);
export const LOCAL_BROWSER_VZ_SHEET_INPUTS = new Set([
  'vzsheet', 'vzekon', 'vzmetric', 'vzcontact', 'vzgroup', 'vzcite', 'vzmath', 'vzform', 'vzchat', 'vzcraft', 'vzmotion',
]);
export const LOCAL_BROWSER_VZ_DOC_OUTPUTS = new Set([
  'json', 'md', 'txt', 'html', 'rtf', 'docx', 'odt', 'vzdoc', 'pdf', 'epub', 'svg', 'png', 'webp', 'jpg', 'jpeg', 'zip',
]);
export const LOCAL_BROWSER_VZ_SHEET_OUTPUTS = new Set([
  'xlsx', 'ods', 'csv', 'tsv', 'json', 'yaml', 'xml',
  'html', 'md', 'pdf', 'txt', 'docx', 'odt', 'rtf', 'epub', 'vzdoc', 'zip',
]);
export const LOCAL_BROWSER_AUDIO_INPUTS = new Set(['mp3', 'wav', 'm4a', 'm4r', 'mka', 'ogg', 'oga', 'weba', 'flac', 'aac', 'opus']);

// Tier 4 Specialized Niche Container (Calibre + Inkscape + GNU LibreDWG + ezdxf/matplotlib + Adobe/Corel libcdr/libwpg on standard-1)
export const TIER4_NICHE_EBOOK_FORMATS = new Set([
  'azw', 'azw3', 'azw4', 'cbc', 'cbr', 'cbz', 'chm',
  'htmlz', 'lit', 'lrf', 'mobi', 'oeb', 'pdb', 'pml', 'prc', 'rb', 'snb', 'tcr', 'txtz',
]);
export const TIER4_NICHE_VECTOR_FORMATS = new Set([
  'ai', 'ait', 'cdr', 'cdt', 'cmx', 'ccx', 'csl', 'des', 'cgm', 'emf', 'fxg', 'sk', 'sk1', 'vsd', 'wmf', 'wpg', 'xd',
  'indd', 'indt', 'idml', 'fm', 'mif',
]);
export const TIER4_NICHE_CAD_FORMATS = new Set(['dwg', 'dxf', 'dgn']);

export function isSpecializedNichePair(sourceExtRaw: string, targetExtRaw: string): boolean {
  const src = normalizeExtension(sourceExtRaw);
  const tgt = normalizeExtension(targetExtRaw);
  if (TIER4_NICHE_CAD_FORMATS.has(src) || TIER4_NICHE_CAD_FORMATS.has(tgt)) return true;
  if (TIER4_NICHE_VECTOR_FORMATS.has(src) || TIER4_NICHE_VECTOR_FORMATS.has(tgt)) return true;
  if (TIER4_NICHE_EBOOK_FORMATS.has(src) || TIER4_NICHE_EBOOK_FORMATS.has(tgt)) return true;
  return false;
}

/**
 * Determines which execution tier handles a given conversion pair in the 4-tier architecture:
 * - Tier 1: Browser/Edge WASM (instant local — strictly verified against local encoder support!)
 * - Tier 2: Slim CF Containers — Office (`basic` 1 GiB) & Asset/RAW/Archive/Fonts (`lite` 256 MiB)
 * - Tier 3: Hybrid Media Engine — CF MediaFfmpegContainer (`standard-2` 6 GiB) + Optional Azure fallback
 * - Tier 4: Specialized Niche Container (`standard-1` 4 GiB / 8 GB disk · scale-to-zero 1m) — Calibre, Inkscape, GNU LibreDWG, ezdxf
 */
export function resolveExecutionTier(
  sourceExtRaw: string,
  targetExtRaw: string,
  inputBytes = 0,
  ocrEnabled = false
): ExecutionTier {
  const src = normalizeExtension(sourceExtRaw);
  const tgt = normalizeExtension(targetExtRaw);
  const srcSpec = getFormatSpec(src);
  const tgtSpec = getFormatSpec(tgt);

  // Tier 3: Heavy video / audio transcoding -> MediaFfmpegContainer / Optional Azure FFmpeg
  if (
    srcSpec?.category === 'video' ||
    tgtSpec?.category === 'video' ||
    (src === 'vzmotion' && ['mp4', 'webm', 'gif', 'mov', 'mkv', 'mp3'].includes(tgt)) ||
    (srcSpec?.category === 'audio' && tgt !== 'wav' && tgt !== 'zip') ||
    (tgtSpec?.category === 'audio' && tgt !== 'wav')
  ) {
    return 'azure_media_worker';
  }

  // Tier 2 OCR: OCR on scanned binary PDFs/DjVu/RAW images -> OfficeContainer (Tesseract OCR / OCRmyPDF)
  if (
    ocrEnabled &&
    (src === 'djvu' || src === 'xps' || (src === 'pdf' && tgt === 'docx') || (srcSpec?.category === 'image' && !LOCAL_BROWSER_IMAGE_INPUTS.has(src)))
  ) {
    return 'cf_container';
  }

  // Local instant Tier 1 Browser/Edge pipelines (STRICTLY matched to browserMediaEngine.ts encoders — zero deadlocks!)
  // Note: archive -> zip (e.g., .rar/.7z/.tar.gz -> .zip) must unpack & repack in Tier 2 AssetRawArchiveContainer.
  if ((src === 'pdf' || src === 'xfdf' || src === 'fdf') && tgt === 'vzform') return 'browser_edge';
  if (['xfdf', 'fdf', 'xmp', 'prproj', 'aepx', 'idml', 'mif'].includes(src) && ['json', 'csv'].includes(tgt)) return 'browser_edge';
  if (LOCAL_BROWSER_ADOBE_ASSET_INPUTS.has(src) && LOCAL_BROWSER_ADOBE_ASSET_OUTPUTS.has(tgt)) return 'browser_edge';
  if (tgt === 'zip' && srcSpec?.category !== 'archive') return 'browser_edge';
  if (LOCAL_BROWSER_VZ_SHEET_INPUTS.has(src) && LOCAL_BROWSER_VZ_SHEET_OUTPUTS.has(tgt)) {
    return 'browser_edge';
  }
  if (srcSpec?.category === 'vz_native' && LOCAL_BROWSER_VZ_DOC_OUTPUTS.has(tgt)) {
    return 'browser_edge';
  }
  if (src === 'pptx' && LOCAL_BROWSER_DOC_OUTPUTS.has(tgt)) {
    return 'browser_edge';
  }
  if (src === 'epub' && LOCAL_BROWSER_DOC_OUTPUTS.has(tgt)) {
    return 'browser_edge';
  }
  if (
    LOCAL_BROWSER_DOC_INPUTS.has(src) &&
    LOCAL_BROWSER_DOC_OUTPUTS.has(tgt) &&
    !(src === 'pdf' && tgt === 'docx')
  ) {
    return inputBytes > 10 * 1024 * 1024 ? 'cf_worker' : 'browser_edge';
  }
  if (LOCAL_BROWSER_DATA_INPUTS.has(src) && LOCAL_BROWSER_DATA_OUTPUTS.has(tgt)) {
    return inputBytes > 10 * 1024 * 1024 ? 'cf_worker' : 'browser_edge';
  }
  if (LOCAL_BROWSER_IMAGE_INPUTS.has(src) && LOCAL_BROWSER_IMAGE_OUTPUTS.has(tgt) && !(src === 'svg' && tgt === 'txt')) {
    return 'browser_edge';
  }
  if (src === 'zip' && ['json', 'txt', 'html'].includes(tgt)) {
    return 'browser_edge';
  }
  if (LOCAL_BROWSER_AUDIO_INPUTS.has(src) && tgt === 'wav') {
    return 'browser_edge';
  }

  // Tier 4: Specialized Niche Container (Kindle/legacy E-books via Calibre, CDR/VSD/AI/WMF via Inkscape, DWG/DXF via LibreDWG + ezdxf)
  if (isSpecializedNichePair(src, tgt)) {
    return 'cf_niche_container';
  }

  // Tier 2: Everything else (Office doc/ppt/xls/pages/key/numbers, docx->epub via Pandoc, Camera RAW, HEIC/JXL, Fonts, RAR/7z/TAR)
  return 'cf_container';
}

export interface CategoryMeta {
  id: FormatCategory;
  label: { id: string; en: string };
  summary: { id: string; en: string };
  commonConversions: CommonConversionPair[];
}

export const FORMAT_CATEGORIES: CategoryMeta[] = [
  {
    id: 'document',
    label: { id: 'Dokumen', en: 'Documents' },
    summary: { id: 'Word, PDF, OpenDocument, Markdown, LaTeX & DjVu (OCR)', en: 'Word, PDF, OpenDocument, Markdown, LaTeX & DjVu (OCR)' },
    commonConversions: [
      { from: 'pdf', to: 'docx', caption: { id: 'Dokumen Word siap edit (OCR opsional)', en: 'Editable Word document (optional OCR)' } },
      { from: 'docx', to: 'pdf', caption: { id: 'PDF siap cetak & arsip', en: 'Print-ready PDF' } },
      { from: 'html', to: 'txt', caption: { id: 'Ekspor teks polos bersih', en: 'Plain text export' } },
    ],
  },
  {
    id: 'image',
    label: { id: 'Gambar & RAW', en: 'Images' },
    summary: { id: 'WebP, AVIF, PNG, JPG, HEIC, PSD & Camera RAW (CR3/NEF/ARW/DNG)', en: 'WebP, AVIF, PNG, JPG, HEIC, PSD & Camera RAW (CR3/NEF/ARW/DNG)' },
    commonConversions: [
      { from: 'heic', to: 'jpg', caption: { id: 'Kompatibilitas galeri kamera', en: 'Camera roll compatibility' } },
      { from: 'png', to: 'webp', caption: { id: 'Optimasi ukuran gambar web', en: 'Smaller web image' } },
      { from: 'tiff', to: 'webp', caption: { id: 'Kompresi pindaian resolusi tinggi', en: 'Compact high-res scan output' } },
    ],
  },
  {
    id: 'video',
    label: { id: 'Video', en: 'Video' },
    summary: { id: 'MP4, WebM, MOV, MKV, AVI, TS, MXF & produksi media (FFmpeg)', en: 'MP4, WebM, MOV, MKV, AVI, TS, MXF & production media (FFmpeg)' },
    commonConversions: [
      { from: 'mov', to: 'mp4', caption: { id: 'Video ramah browser', en: 'Browser-friendly video' } },
      { from: 'mkv', to: 'webm', caption: { id: 'Pemutaran web ringan', en: 'Web playback' } },
      { from: 'avi', to: 'mp4', caption: { id: 'Kompatibilitas semua perangkat', en: 'Device compatibility' } },
    ],
  },
  {
    id: 'audio',
    label: { id: 'Audio', en: 'Audio' },
    summary: { id: 'WAV, MP3, FLAC, M4A, AAC, OGG, OPUS & audio profesional', en: 'WAV, MP3, FLAC, M4A, AAC, OGG, OPUS & pro audio' },
    commonConversions: [
      { from: 'wav', to: 'mp3', caption: { id: 'Audio terkompresi ringkas', en: 'Compressed audio' } },
      { from: 'flac', to: 'm4a', caption: { id: 'Pustaka portabel berkualitas tinggi', en: 'Portable lossless library' } },
      { from: 'oga', to: 'aac', caption: { id: 'Pemutaran perangkat seluler', en: 'Mobile playback' } },
    ],
  },
  {
    id: 'spreadsheet',
    label: { id: 'Spreadsheet & Data', en: 'Spreadsheets' },
    summary: { id: 'XLSX, ODS, CSV, Numbers, XLS + JSON, YAML, TSV, XML', en: 'XLSX, ODS, CSV, Numbers, XLS + JSON, YAML, TSV, XML' },
    commonConversions: [
      { from: 'xlsx', to: 'csv', caption: { id: 'Ekspor data tabel universal', en: 'Data export' } },
      { from: 'ods', to: 'xlsx', caption: { id: 'Alur kerja Excel lintas tim', en: 'Excel workflow' } },
      { from: 'numbers', to: 'pdf', caption: { id: 'Laporan siap bagikan', en: 'Shareable report' } },
    ],
  },
  {
    id: 'presentation',
    label: { id: 'Presentasi (Slide)', en: 'Slides' },
    summary: { id: 'PPTX, PPT, KEY, ODP, PPSX, DPS (mendukung OCR & ekstrak teks)', en: 'PPTX, PPT, KEY, ODP, PPSX, DPS (OCR & text extraction supported)' },
    commonConversions: [
      { from: 'pptx', to: 'pdf', caption: { id: 'Handover dek presentasi', en: 'Deck handoff' } },
      { from: 'key', to: 'pptx', caption: { id: 'Edit lanjut di PowerPoint', en: 'PowerPoint editing' } },
      { from: 'odp', to: 'pdf', caption: { id: 'Salinan ulasan siap baca', en: 'Review copy' } },
    ],
  },
  {
    id: 'ebook',
    label: { id: 'E-book', en: 'E-books' },
    summary: { id: 'EPUB, MOBI, AZW3, CBZ, CBR, FB2, CHM & komik digital', en: 'EPUB, MOBI, AZW3, CBZ, CBR, FB2, CHM & digital comics' },
    commonConversions: [
      { from: 'epub', to: 'pdf', caption: { id: 'Bacaan tata letak tetap', en: 'Fixed-layout reading' } },
      { from: 'mobi', to: 'epub', caption: { id: 'Format e-reader modern', en: 'Modern ereader format' } },
      { from: 'azw', to: 'pdf', caption: { id: 'Arsip dokumen buku digital', en: 'Document archive' } },
    ],
  },
  {
    id: 'archive',
    label: { id: 'Arsip', en: 'Archives' },
    summary: { id: 'ZIP, ZST, TAR.ZST, LZ4, 7Z, TAR.GZ, RAR (ekstrak saja) & lainnya', en: 'ZIP, ZST, TAR.ZST, LZ4, 7Z, TAR.GZ, RAR (extract-only) & more' },
    commonConversions: [
      { from: 'rar', to: 'zip', caption: { id: 'Ekstrak RAR ke arsip standar ZIP', en: 'Extract RAR to standard ZIP' } },
      { from: 'rar', to: 'tar.zst', caption: { id: 'Ekstrak RAR ke Zstandard padat', en: 'Extract RAR to compact Zstandard' } },
      { from: 'tar.gz', to: 'zip', caption: { id: 'Berbagi lintas desktop', en: 'Desktop sharing' } },
    ],
  },
  {
    id: 'vector',
    label: { id: 'Vektor', en: 'Vector' },
    summary: { id: 'SVG, AI, AIT, XD, FXG, CDR, CDT, CMX, DES, WPG, EMF & VSD', en: 'SVG, AI, AIT, XD, FXG, CDR, CDT, CMX, DES, WPG, EMF & VSD' },
    commonConversions: [
      { from: 'svg', to: 'png', caption: { id: 'Pratinjau raster web', en: 'Web preview' } },
      { from: 'ai', to: 'svg', caption: { id: 'Serah terima aset vektor', en: 'Vector handoff' } },
      { from: 'cdr', to: 'svg', caption: { id: 'Konversi CorelDRAW ke SVG', en: 'CorelDRAW to SVG' } },
    ],
  },
  {
    id: 'cad',
    label: { id: 'CAD', en: 'CAD' },
    summary: { id: 'DWG, DXF & DWF gambar teknik arsitektur/mesin', en: 'DWG, DXF & DWF engineering drawings' },
    commonConversions: [
      { from: 'dwg', to: 'dxf', caption: { id: 'Pertukaran CAD lintas perangkat', en: 'CAD interchange' } },
      { from: 'dxf', to: 'pdf', caption: { id: 'Ulasan gambar teknik', en: 'Review drawing' } },
      { from: 'dwf', to: 'pdf', caption: { id: 'Distribusi dokumen cetak biru', en: 'Blueprint sharing' } },
    ],
  },
  {
    id: 'font',
    label: { id: 'Fon', en: 'Fonts' },
    summary: { id: 'WOFF2, WOFF, TTF, OTF & EOT untuk web & desktop', en: 'WOFF2, WOFF, TTF, OTF & EOT for web & desktop' },
    commonConversions: [
      { from: 'ttf', to: 'woff2', caption: { id: 'Optimasi fon web modern', en: 'Modern web font optimization' } },
      { from: 'otf', to: 'ttf', caption: { id: 'Kompatibilitas OS & Office', en: 'OS & Office compatibility' } },
      { from: 'woff', to: 'woff2', caption: { id: 'Kompresi Brotli lebih ringan', en: 'Smaller Brotli font payload' } },
    ],
  },
  {
    id: 'vz_native',
    label: { id: 'Paket VZ', en: 'VZ Native' },
    summary: { id: '17 .vz* Open Package v2 · .vzcite · .vzdesk · .vzbk', en: '17 .vz* Open Package v2 · .vzcite · .vzdesk · .vzbk' },
    commonConversions: [
      { from: 'vzdoc', to: 'pdf', caption: { id: 'Ekspor dokumen VZ Docs ke PDF', en: 'VZ Docs export to PDF' } },
      { from: 'vzsheet', to: 'xlsx', caption: { id: 'Ekspor VZ Sheets ke Excel', en: 'VZ Sheets export to Excel' } },
      { from: 'vzbk', to: 'zip', caption: { id: 'Bongkar cadangan VZ Builder', en: 'Unpack VZ Builder backup' } },
    ],
  },
];

export interface DynamicSeoMeta {
  title: string;
  description: string;
  canonicalPath: string;
  ogImageUrl: string;
  sourceExt?: string;
  targetExt?: string;
}

/**
 * Shared SEO route resolver used both by the SPA router and Cloudflare Worker HTMLRewriter
 * so URLs like /changelog, /docx-ke-pdf, /dwg-ke-svg, or /vzdoc-ke-pdf get rich dynamic <title>, <meta>, and OG tags!
 */
export function resolveDynamicSeoMeta(pathname: string): DynamicSeoMeta {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const match = cleanPath.match(/^\/([a-z0-9.]+)-(?:ke|to)-([a-z0-9.]+)$/i);
  if (match) {
    const src = normalizeExtension(match[1]);
    const tgt = normalizeExtension(match[2]);
    const srcSpec = getFormatSpec(src);
    const tgtSpec = getFormatSpec(tgt);
    if (srcSpec && tgtSpec) {
      return {
        title: `Konversi ${src.toUpperCase()} ke ${tgt.toUpperCase()} Gratis & Cepat · VZ Convert (convert.vz.gay)`,
        description: `Ubah berkas ${srcSpec.label} menjadi ${tgtSpec.label} langsung di browser atau mesin konversi awan multi-tier dengan OCR opsional dan auto-hapus server 3 jam. Bagian dari ekosistem vz.gay.`,
        canonicalPath: `/${src}-ke-${tgt}`,
        ogImageUrl: `https://convert.vz.gay/api/og?from=${encodeURIComponent(src)}&to=${encodeURIComponent(tgt)}`,
        sourceExt: src,
        targetExt: tgt,
      };
    }
  }

  if (cleanPath === '/changelog') {
    return {
      title: 'Changelog & Catatan Rilis (v0.1.0-dev s.d. v0.8.0-dev) · VZ Convert (convert.vz.gay)',
      description:
        'Riwayat pengembangan SemVer VZ Convert hingga v0.8.0-dev: Akun VZ OIDC PKCE (accounts.vz.gay), 286 format termasuk keluarga lengkap Adobe & Corel, 2-Mode OCR Searchable PDF dengan kunci anti-copy, PDF Studio & VZ Forms, serta Split/Merge Media & Arsip.',
      canonicalPath: '/changelog',
      ogImageUrl: 'https://convert.vz.gay/api/og?view=changelog',
    };
  }

  if (cleanPath === '/pdf-studio') {
    return {
      title: 'PDF Studio Lengkap, 2-Mode OCR Searchable PDF & VZ Forms · VZ Convert (convert.vz.gay)',
      description:
        'Organize drag-and-drop, Edit & Sign, Compare, Repair, PDF/A, Translate 2-mode, jembatan VZ Forms (forms.vz.gay), serta 2-Mode OCR (Ekstrak Teks + Searchable Text PDF Dual-Layer/Reflowed dengan kunci salin) di convert.vz.gay.',
      canonicalPath: '/pdf-studio',
      ogImageUrl: 'https://convert.vz.gay/api/og?view=pdf-studio',
    };
  }

  if (cleanPath === '/media-studio') {
    return {
      title: 'Media Studio Lite — Kanvas Crop, Upscale Tajam & Gelombang Audio · VZ Convert (convert.vz.gay)',
      description:
        'Kanvas visual lokal untuk crop tarik-garis, putar, upscale tajam Foto & Vektor SVG (tanpa batas 150px), trim timeline Video/GIF, serta visualisasi gelombang Audio di convert.vz.gay.',
      canonicalPath: '/media-studio',
      ogImageUrl: 'https://convert.vz.gay/api/og?view=media-studio',
    };
  }

  if (cleanPath === '/vz-package') {
    return {
      title: 'Inspektor & Konverter Paket .vz* (VZ Open Package v2.0.0) · VZ Convert (convert.vz.gay)',
      description:
        'Periksa manifest SHA-256 dan konversi 20 format native ekosistem vz.gay (.vzdoc, .vzsheet, .vzslide, .vzform, .vzcite, .vzdesk, .vzbk) ke PDF, DOCX, XLSX, atau ZIP.',
      canonicalPath: '/vz-package',
      ogImageUrl: 'https://convert.vz.gay/api/og?view=vz-package',
    };
  }

  if (cleanPath === '/api-docs' || cleanPath === '/ecosystem') {
    return {
      title: 'Dokumentasi REST API v1 & Integrasi Ekosistem · VZ Convert (convert.vz.gay)',
      description:
        'Integrasi konversi 286 format via REST API v1, batch split/merge, autentikasi Akun VZ OIDC PKCE, dan webhook HMAC-SHA256.',
      canonicalPath: '/api-docs',
      ogImageUrl: 'https://convert.vz.gay/api/og?view=ecosystem',
    };
  }

  if (cleanPath === '/legal') {
    return {
      title: 'Kebijakan Privasi (UU PDP), Syarat Layanan & Retensi 3 Jam · VZ Convert (convert.vz.gay)',
      description:
        'Kepatuhan UU No. 27/2022 (UU PDP), kebijakan TLD .gay, penghapusan otomatis berkas sementara maksimal 3 jam, dan pelaporan Abuse/DMCA oleh PT Galeri Langkah Bahagia Yuwana (galbay).',
      canonicalPath: '/legal',
      ogImageUrl: 'https://convert.vz.gay/api/og?view=legal',
    };
  }

  return {
    title: 'VZ Convert — Konverter 286 Format, PDF Studio & 2-Mode OCR · convert.vz.gay',
    description:
      'Konversi 286 ekstensi lintas 12 kategori termasuk keluarga lengkap Adobe & Corel, PDF Studio & VZ Forms, Split/Merge Media & Arsip, 2-Mode OCR Searchable PDF, dan mesin konversi awan multi-tier di convert.vz.gay.',
    canonicalPath: '/',
    ogImageUrl: 'https://convert.vz.gay/api/og',
  };
}
