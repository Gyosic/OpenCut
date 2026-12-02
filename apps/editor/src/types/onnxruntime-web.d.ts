// onnxruntime-web's package.json "exports" has no "types" condition, so
// bundler module resolution misses its typings. Load the package's own
// declaration file (it re-exports onnxruntime-common's types).
/// <reference path="../../node_modules/onnxruntime-web/types.d.ts" />
