import { expect, it } from 'vitest';
import { drawsWithoutCard } from '../src/hud/no_graphics';
it('knows a browser that draws without the graphics card by the name of its renderer', () => {
  for (const r of ['ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'llvmpipe (LLVM 17.0.6, 256 bits)']) expect(drawsWithoutCard(r)).toBe(true);
  for (const r of ['ANGLE (AMD, AMD Radeon(TM) 840M Graphics (0x00001114) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple GPU', 'Mali-G78', 'WebKit WebGL', '', undefined])
    expect(drawsWithoutCard(r)).toBe(false);
});
