import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { matte } from './matte';

describe('the matte finish', () => {
    it('takes the place of every light three.js would shine on them', () => {
        const { vertexShader, fragmentShader } = THREE.ShaderLib.lambert;
        const shader = { uniforms: {}, vertexShader, fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
        matte({}, 'test', () => {}).onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
        expect(shader.fragmentShader).not.toContain('#include <lights_fragment');
        expect(shader.fragmentShader).toContain('* falling(');
        expect(Object.keys(shader.uniforms)).toEqual(['uFinish', 'uBright']);
    });
});
