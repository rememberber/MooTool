declare const __MOOTOOL_PP_OCR__: boolean

declare module 'virtual:ocr-opencv' {
  const cv: { Mat?: unknown; onRuntimeInitialized?: () => void; onAbort?: () => void }
  export default cv
}

declare module 'clipper-lib' {
  const clipper: unknown
  export default clipper
}
