// The grain of what the ring's items are made of: no old metal, stone or
// leather shines the same all over.

/** Noise between 0 and 1 in the item's own space, for a fragment shader. */
export const GRAIN = /* glsl */ `
varying vec3 vArtifactPos;
float artifactHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float artifactValueNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(artifactHash(i), artifactHash(i + vec3(1, 0, 0)), f.x),
            mix(artifactHash(i + vec3(0, 1, 0)), artifactHash(i + vec3(1, 1, 0)), f.x), f.y),
        mix(mix(artifactHash(i + vec3(0, 0, 1)), artifactHash(i + vec3(1, 0, 1)), f.x),
            mix(artifactHash(i + vec3(0, 1, 1)), artifactHash(i + vec3(1, 1, 1)), f.x), f.y),
        f.z);
}
/** Coarse wear and fine grain together; from afar, where the fine would flicker, it is even. */
float artifactGrain() {
    float fine = 1.0 - smoothstep(0.35, 1.0, length(fwidth(vArtifactPos)) * 55.0);
    return 0.65 * artifactValueNoise(vArtifactPos * 18.0) + 0.35 * mix(0.5, artifactValueNoise(vArtifactPos * 55.0), fine);
}
/** Where a surface faces once it has these heights on it. */
vec3 artifactRelief(vec3 surface, vec3 facing, float height, float side) {
    vec3 across = dFdx(surface);
    vec3 up = dFdy(surface);
    vec3 a = cross(up, facing);
    vec3 b = cross(facing, across);
    float size = dot(across, a) * side;
    return normalize(abs(size) * facing - sign(size) * (dFdx(height) * a + dFdy(height) * b));
}
`;

/** Hands the item's own space to the fragment shader. */
export const withPlace = (vertexShader: string): string =>
    vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vArtifactPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvArtifactPos = position;');
