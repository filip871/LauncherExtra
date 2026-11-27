use anyhow::Result;
use tracing_subscriber::EnvFilter;

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env().add_directive("info".parse()?))
        .init();

    tracing::info!("ExtraEngine v0 scaffold starting");
    tracing::info!("protocol/auth/world/physics/render/audio/launcher_bridge crates linked");

    // TODO: create window + renderer, load profile from launcher bridge, connect protocol.
    let _render = extra_render::RenderEngine::new()?;
    let _audio = extra_audio::AudioEngine::new()?;

    tracing::info!("Scaffold initialized. Next step: implement winit/wgpu render loop and MC protocol.");
    Ok(())
}
