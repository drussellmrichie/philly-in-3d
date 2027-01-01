/**
 * The shader warm-up's list (scene/warm_shaders.ts) and what turns it into the sources the page compiles: plain
 * functions with no imports, so render/warm_shaders.mjs can use them under Node too.
 */
export interface WarmList {
  /** luma.gl's GPU name on the machine that captured the list ('amd', 'nvidia', ...) */
  gpu: string;
  /** the extensions the page's context asks for, in order */
  exts: string[];
  /** the distinct lines of all sources, and each source as indices into them */
  lines: string[];
  sources: number[][];
  /** [vertex, fragment] source indices, in the order the page linked them */
  programs: [number, number][];
  /** how many of `programs` the load builds (the rest come later: zoom, years) */
  load: number;
  /** how many of `programs` the first frame needs */
  first?: number;
}

// Copied from luma.gl 9.4 (webgl-device-info.js identifyGPUVendor, shadertools platform-defines.js); warm_shaders.mjs
// --check confirms the block for the capturing machine's GPU is found in its sources.
export function gpuOf(vendor: string, renderer: string): string {
  const any = (re: RegExp) => re.test(vendor) || re.test(renderer);
  if (any(/NVIDIA/i)) return 'nvidia';
  if (any(/INTEL/i)) return 'intel';
  if (any(/Apple/i)) return 'apple';
  if (any(/AMD/i) || any(/ATI/i)) return 'amd';
  if (any(/SwiftShader/i)) return 'software';
  return 'unknown';
}

export function platformDefines(gpu: string): string {
  switch (gpu.toLowerCase()) {
    case 'apple':
      return `\
#define APPLE_GPU
// Apple optimizes away the calculation necessary for emulated fp64
#define LUMA_FP64_CODE_ELIMINATION_WORKAROUND 1
#define LUMA_FP32_TAN_PRECISION_WORKAROUND 1
// Intel GPU doesn't have full 32 bits precision in same cases, causes overflow
#define LUMA_FP64_HIGH_BITS_OVERFLOW_WORKAROUND 1
`;
    case 'nvidia':
      return `\
#define NVIDIA_GPU
// Nvidia optimizes away the calculation necessary for emulated fp64
#define LUMA_FP64_CODE_ELIMINATION_WORKAROUND 1
`;
    case 'intel':
      return `\
#define INTEL_GPU
// Intel optimizes away the calculation necessary for emulated fp64
#define LUMA_FP64_CODE_ELIMINATION_WORKAROUND 1
// Intel's built-in 'tan' function doesn't have acceptable precision
#define LUMA_FP32_TAN_PRECISION_WORKAROUND 1
// Intel GPU doesn't have full 32 bits precision in same cases, causes overflow
#define LUMA_FP64_HIGH_BITS_OVERFLOW_WORKAROUND 1
`;
    case 'amd':
      return `\
#define AMD_GPU
`;
    default:
      return `\
#define DEFAULT_GPU
// Prevent driver from optimizing away the calculation necessary for emulated fp64
#define LUMA_FP64_CODE_ELIMINATION_WORKAROUND 1
// Headless Chrome's software shader 'tan' function doesn't have acceptable precision
#define LUMA_FP32_TAN_PRECISION_WORKAROUND 1
// If the GPU doesn't have full 32 bits precision, will causes overflow
#define LUMA_FP64_HIGH_BITS_OVERFLOW_WORKAROUND 1
`;
  }
}

/** The list's sources as the page will compile them on a machine whose GPU luma.gl calls `gpu`. */
export function decodeSources(list: WarmList, gpu: string): string[] {
  const from = platformDefines(list.gpu), to = platformDefines(gpu);
  return list.sources.map(ix => {
    const src = ix.map(i => list.lines[i]).join('\n');
    return from === to ? src : src.replace(from, to);
  });
}
