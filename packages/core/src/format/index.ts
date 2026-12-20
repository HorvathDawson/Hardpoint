/** Native `.susp` document format (UTF-8 JSON) and the original `.sa` round trip. Spec: docs/FILE-FORMAT.md. */
export * from './types';
export {
  canonicalText, stringifyPretty, pointer as jsonPointer,
} from './json';
export {
  HEADER_FIELDS, SETUP_ROWS, END_SPEC_IDS, hardpointRows, titleId, type HeaderField, type HardpointRow, type FieldKind,
} from './fields';
export { toNative, nativeToFile, writeNative, hardpointIdsOf, GENERATOR, type ToNativeOptions } from './native';
export { validateNative, sanitizeWorkspace, type ValidationResult } from './validate';
export { migrate, MIGRATIONS, type Migration, type MigrateOptions, type MigrateResult, type NativeObject } from './migrate';
export {
  captureSaRestore, writeSaLines, joinSaLines, layoutOfLine1, type SaLayout, type SaRestore, type SaLinePatch, type SaModel,
} from './saLayout';
export {
  detectFormat, documentBaseName, nativeFileName, isNativeName, fromNative, readDocument, toSa, writeNativeText, FILE_ENCODING,
  type DocumentFormat, type LoadedDocument, type NativeRead, type SaExport,
} from './document';
export {
  LINK_VERSION, LINK_PARAM, FILE_PARAM, LINK_WARN_LENGTH, LINK_MAX_PAYLOAD, LINK_MAX_DOCUMENT, SHARED_DOCUMENT_NAME, DesignLinkError,
  base64UrlEncode, base64UrlDecode, linkDocument, encodeDesignPayload, decodeDesignPayload, remoteFileName, designFromUrl, urlWithoutDesign,
  designLink, shareLinkNotice, type StreamApi, type DesignPayloadOptions, type DecodedDesign, type UrlDesign,
} from './link';
