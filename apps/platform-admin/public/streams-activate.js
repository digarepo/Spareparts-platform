try {
  if (
    (typeof TextEncoderStream === 'undefined' || window.__webStreamsPolyfillActive === true) &&
    typeof TransformStream === 'function'
  ) {
    window.TextEncoderStream = function () {
      var encoder = new TextEncoder();
      var transformer = new TransformStream({
        transform: function (chunk, controller) {
          var encoded = encoder.encode(String(chunk));
          if (encoded.byteLength > 0) {
            controller.enqueue(encoded);
          }
        },
      });
      this.readable = transformer.readable;
      this.writable = transformer.writable;
    };
  }
} catch {
  /* stream activation is best-effort */
}
