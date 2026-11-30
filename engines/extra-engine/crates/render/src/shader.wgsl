struct Camera {
    view_proj: mat4x4<f32>,
    position: vec4<f32>,
    screen: vec4<f32>, // x=width, y=height, z=time_of_day 0..1, w=sun_height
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

fn sun_dir() -> vec3<f32> {
    let t = camera.screen.z * 6.283185307;
    return normalize(vec3<f32>(cos(t) * 0.35, sin(t), sin(t) * 0.25));
}

fn sky_colors() -> array<vec3<f32>, 4> {
    let day_top = vec3<f32>(0.30, 0.55, 0.95);
    let day_bot = vec3<f32>(0.72, 0.86, 1.0);
    let dusk_top = vec3<f32>(0.16, 0.20, 0.42);
    let dusk_bot = vec3<f32>(0.95, 0.52, 0.32);
    let night_top = vec3<f32>(0.02, 0.04, 0.10);
    let night_bot = vec3<f32>(0.05, 0.07, 0.16);
    let sun_h = camera.screen.w;
    let day_mix = clamp(sun_h * 1.8 + 0.1, 0.0, 1.0);
    let dusk_mix = clamp(1.0 - abs(sun_h) * 2.5, 0.0, 1.0) * (1.0 - day_mix * 0.5);
    var top = mix(night_top, day_top, day_mix);
    var bot = mix(night_bot, day_bot, day_mix);
    top = mix(top, dusk_top, dusk_mix * 0.7);
    bot = mix(bot, dusk_bot, dusk_mix);
    return array<vec3<f32>, 4>(top, bot, vec3<f32>(0.0), vec3<f32>(0.0));
}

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
    let sdir = sun_dir();
    let diffuse = max(dot(normalize(in.normal), sdir), 0.0);
    let sun_h = camera.screen.w;
    let ambient = mix(0.18, 0.42, clamp(sun_h + 0.2, 0.0, 1.0));
    let sun_strength = clamp(sun_h * 1.2, 0.0, 1.0);
    let light = ambient + sun_strength * 0.65 * diffuse;
    let dist = length(in.world - camera.position.xyz);
    let fog = clamp((dist - 70.0) / 120.0, 0.0, 1.0);
    let sky = sky_colors();
    let horizon = sky[1];
    let lit = albedo.rgb * light;
    return vec4<f32>(mix(lit, horizon, fog), albedo.a);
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
    let sky = sky_colors();
    return vec4<f32>(mix(sky[1], sky[0], in.t), 1.0);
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

// UI pipeline: colored quads in NDC-ish screen space passed as vertex data.
struct UiIn {
    @location(0) pos: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
};

struct UiOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
};

@vertex
fn ui_vs(in: UiIn) -> UiOut {
    var out: UiOut;
    let x = (in.pos.x / max(camera.screen.x, 1.0)) * 2.0 - 1.0;
    let y = 1.0 - (in.pos.y / max(camera.screen.y, 1.0)) * 2.0;
    out.clip = vec4<f32>(x, y, 0.0, 1.0);
    out.uv = in.uv;
    out.color = in.color;
    return out;
}

@fragment
fn ui_fs(in: UiOut) -> @location(0) vec4<f32> {
    let tex = textureSample(atlas, atlas_sampler, in.uv);
    // If uv is outside normal atlas range marker (negative), use solid color.
    if (in.uv.x < -0.5) {
        return in.color;
    }
    return vec4<f32>(tex.rgb * in.color.rgb, tex.a * in.color.a);
}
