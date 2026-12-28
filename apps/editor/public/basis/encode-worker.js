/**
 * Classic Worker: Basis Universal KTX2 encode (engineplan §3.5).
 * Protocol:
 *   { type: "init" }
 *   { type: "encode", id, source, mime, settings }  // preferred — decode+clamp+align here
 *   { type: "encode", id, rgba, width, height, settings }  // Safari fallback
 * Replies: loaded | decoded | encoded | error | decode_unavailable
 * `decoded` says that the source and its full-size pixels are released, so the
 * editor may start to decode the next texture; `decode_unavailable` gives the
 * source back, which the editor transferred here and no longer holds.
 */
let moduleInstance = null;

function post(msg, transfer) {
  self.postMessage(msg, transfer);
}

/**
 * Frees a buffer's memory now rather than at the next garbage collection: an
 * encode blocks this thread for seconds, and nothing is collected meanwhile.
 */
function release(buffer) {
  if (buffer && typeof buffer.transfer === "function" && !buffer.detached) buffer.transfer(0);
}

function clampSize(width, height, maxDimension) {
  const longest = Math.max(width, height);
  if (!maxDimension || longest <= maxDimension) {
    return { width: width, height: height };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// Mirrors textureEncodeSize (packages/assets/src/texture-compression.ts):
// clamp, then round each edge up to blockAlign (set by textureEncodePadding
// for compressed non-atlas Textures and Particle, which stay on the 4-texel
// ASTC/BC7 block grid). Pinned against the TS helper by
// apps/editor/src/lib/encode-worker.test.ts.
function encodeSize(width, height, settings) {
  const size = clampSize(width, height, settings.maxDimension || 2048);
  const align = settings.blockAlign;
  if (!align || align <= 1) return size;
  return {
    width: Math.ceil(size.width / align) * align,
    height: Math.ceil(size.height / align) * align,
  };
}

function decodeSourceInWorker(sourceBuffer, settings, mime) {
  if (typeof createImageBitmap !== "function") {
    return Promise.reject(new Error("createImageBitmap unavailable in encode worker"));
  }
  if (typeof OffscreenCanvas === "undefined") {
    return Promise.reject(new Error("OffscreenCanvas unavailable in encode worker"));
  }
  const blob = new Blob([sourceBuffer], mime ? { type: mime } : undefined);
  return createImageBitmap(blob).then(function (bitmap) {
    const size = encodeSize(bitmap.width, bitmap.height, settings);
    const canvas = new OffscreenCanvas(size.width, size.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      throw new Error("2D context unavailable for texture encode");
    }
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    const imageData = ctx.getImageData(0, 0, size.width, size.height);
    bitmap.close();
    // An empty canvas holds no pixels of its own.
    canvas.width = 0;
    canvas.height = 0;
    return {
      rgba: new Uint8Array(imageData.data.buffer),
      width: size.width,
      height: size.height,
    };
  });
}

function encodeRgba(id, rgba, width, height, settings) {
  let encoder = null;
  try {
    encoder = new moduleInstance.BasisEncoder();
    encoder.setCreateKTX2File(true);
    encoder.setKTX2UASTCSupercompression(true);
    encoder.setUASTC(true);
    encoder.setMipGen(Boolean(settings && settings.generateMipmaps));
    // The mean of colors is taken in light, of directions and amounts as they are.
    encoder.setMipSRGB(Boolean(settings && settings.colorMipmaps));
    if (typeof (settings && settings.quality) === "number" && encoder.setQualityLevel) {
      encoder.setPackUASTCFlags(Math.max(0, Math.min(3, settings.quality | 0)));
    }
    encoder.setPerceptual(true);
    if (encoder.setKTX2SRGBTransferFunc) {
      encoder.setKTX2SRGBTransferFunc(true);
    }
    const imgType =
      moduleInstance.ldr_image_type && moduleInstance.ldr_image_type.cRGBA32
        ? moduleInstance.ldr_image_type.cRGBA32.value
        : false;
    encoder.setSliceSourceImage(0, rgba, width | 0, height | 0, imgType);
    // UASTC stores a byte for each pixel and the mipmaps a third more; the rest covers block rounding and headers.
    const outBytes = Math.ceil(width * height * 1.5) + 1024 * 1024;
    // The encoder has its own copy of the pixels.
    release(rgba.buffer);
    const out = new Uint8Array(outBytes);
    const started = performance.now();
    const len = encoder.encode(out);
    const wallMs = performance.now() - started;
    if (!len) {
      post({ type: "error", id: id, error: "BasisEncoder.encode returned 0" });
      return;
    }
    const ktx2 = out.slice(0, len);
    release(out.buffer);
    post(
      {
        type: "encoded",
        id: id,
        wallMs: wallMs,
        pixels: width * height,
        ktx2: ktx2.buffer,
      },
      [ktx2.buffer],
    );
  } catch (err) {
    post({ type: "error", id: id, error: String(err) });
  } finally {
    if (encoder) {
      try {
        encoder.delete();
      } catch (_) {
        /* ignore */
      }
    }
  }
}

self.onmessage = function (event) {
  const msg = event.data || {};
  if (msg.type === "init") {
    if (moduleInstance) {
      post({ type: "loaded" });
      return;
    }
    try {
      importScripts("basis_encoder.js");
      if (typeof BASIS !== "function") {
        post({ type: "error", error: "BASIS factory missing after importScripts" });
        return;
      }
      const absMain = new URL("basis_encoder.js", self.location.href).href;
      BASIS({
        mainScriptUrlOrBlob: absMain,
        locateFile: function (file) {
          return new URL(file, self.location.href).href;
        },
      })
        .then(function (mod) {
          moduleInstance = mod;
          if (mod.initializeBasis) mod.initializeBasis();
          post({ type: "loaded" });
        })
        .catch(function (err) {
          post({ type: "error", error: String(err) });
        });
    } catch (err) {
      post({ type: "error", error: String(err) });
    }
    return;
  }

  if (msg.type === "encode") {
    if (!moduleInstance) {
      post({ type: "error", id: msg.id, error: "encode before init" });
      return;
    }
    const settings = msg.settings || {};
    if (msg.source) {
      decodeSourceInWorker(msg.source, settings, msg.mime).then(
        function (decoded) {
          release(msg.source);
          post({ type: "decoded", id: msg.id });
          encodeRgba(msg.id, decoded.rgba, decoded.width, decoded.height, settings);
        },
        function (err) {
          post(
            {
              type: "decode_unavailable",
              id: msg.id,
              error: String(err && err.message ? err.message : err),
              source: msg.source,
            },
            [msg.source],
          );
        },
      );
      return;
    }
    if (msg.rgba) {
      encodeRgba(
        msg.id,
        new Uint8Array(msg.rgba),
        msg.width,
        msg.height,
        settings,
      );
      return;
    }
    post({ type: "error", id: msg.id, error: "encode missing source or rgba" });
  }
};
