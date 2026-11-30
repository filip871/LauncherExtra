struct Camera {
    view_proj: mat4x4<f32>,
    position: vec4<f32>,
    screen: vec4<f32>,
};

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var atlas_sampler: sampler;

struct VsIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
};

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) world: vec3<f32>,
};

@vertex
fn vs(in: VsIn) -> VsOut {
    var out: VsOut;
    out.clip = camera.view_proj * vec4<f32>(in.position, 1.0);
    out.uv = in.uv;
    out.normal = in.normal;
    out.world = in.position;
    return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4<f32> {
    let albedo = textureSample(atlas, atlas_sampler, in.uv);
    let sun = normalize(vec3<f32>(0.35, 0.9, 0.25));
    let diffuse = max(dot(normalize(in.normal), sun), 0.0);
    let light = 0.48 + 0.52 * diffuse;
    let dist = length(in.world - camera.position.xyz);
    let fog = clamp((dist - 62.0) / 96.0, 0.0, 1.0);
    let horizon = vec3<f32>(0.60, 0.78, 0.98);
    return vec4<f32>(mix(albedo.rgb * light, horizon, fog), 1.0);
}

struct SkyOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) t: f32,
};

@vertex
fn sky_vs(@builtin(vertex_index) index: u32) -> SkyOut {
    var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0),
    );
    let p = positions[index];
    var out: SkyOut;
    out.clip = vec4<f32>(p, 0.9999, 1.0);
    out.t = clamp(p.y * 0.5 + 0.5, 0.0, 1.0);
    return out;
}

@fragment
fn sky_fs(in: SkyOut) -> @location(0) vec4<f32> {
    let bottom = vec3<f32>(0.78, 0.87, 0.99);
    let top = vec3<f32>(0.32, 0.56, 0.92);
    return vec4<f32>(mix(bottom, top, in.t), 1.0);
}

@vertex
fn cross_vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
    var verts = array<vec2<f32>, 12>(
        vec2<f32>(-0.014, -0.0018),
        vec2<f32>(0.014, -0.0018),
        vec2<f32>(0.014, 0.0018),
        vec2<f32>(-0.014, -0.0018),
        vec2<f32>(0.014, 0.0018),
        vec2<f32>(-0.014, 0.0018),
        vec2<f32>(-0.0018, -0.016),
        vec2<f32>(0.0018, -0.016),
        vec2<f32>(0.0018, 0.016),
        vec2<f32>(-0.0018, -0.016),
        vec2<f32>(0.0018, 0.016),
        vec2<f32>(-0.0018, 0.016),
    );
    let aspect = camera.screen.x / max(camera.screen.y, 1.0);
    let p = vec2<f32>(verts[index].x / aspect, verts[index].y);
    return vec4<f32>(p, 0.0, 1.0);
}

@fragment
fn cross_fs() -> @location(0) vec4<f32> {
    return vec4<f32>(1.0, 1.0, 1.0, 0.95);
}
