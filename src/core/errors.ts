export type PDFErrorCode =
  | 'UNKNOWN'
  | 'FILE'
  | 'FORMAT'
  | 'PASSWORD'
  | 'SECURITY'
  | 'PAGE'
  | 'CLOSED'
  | 'NOT_FOUND'
  | 'INVALID_ARGUMENT'
  | 'UNSUPPORTED'
  | 'OPERATION_FAILED';

/** Error thrown by xpdfjs. Inspect `code` to handle specific failures (e.g. `PASSWORD`). */
export class PDFError extends Error {
  readonly code: PDFErrorCode;
  constructor(code: PDFErrorCode, message: string) {
    super(message);
    this.name = 'PDFError';
    this.code = code;
  }
}

/** Map `FPDF_GetLastError()` to an error code. */
export function lastErrorCode(err: number): PDFErrorCode {
  switch (err) {
    case 2:
      return 'FILE';
    case 3:
      return 'FORMAT';
    case 4:
      return 'PASSWORD';
    case 5:
      return 'SECURITY';
    case 6:
      return 'PAGE';
    default:
      return 'UNKNOWN';
  }
}
