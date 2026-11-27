//! Renderer: chunk meshing, camera, lighting/shadows/water/postprocess (wgpu).

use anyhow::Result;
use glam::{Mat4, Vec3};

#[derive(Debug, Clone)]
pub struct Camera {
    pub position: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub fov_deg: f32,
}

impl Default for Camera {
    fn default() -> Self {
        Self { position: Vec3::new(0.0, 80.0, 0.0), yaw: 0.0, pitch: 0.0, fov_deg: 70.0 }
    }
}

impl Camera {
    pub fn view_proj(&self, aspect: f32) -> Mat4 {
        let forward = Vec3::new(
            self.yaw.cos() * self.pitch.cos(),
            self.pitch.sin(),
            self.yaw.sin() * self.pitch.cos(),
        ).normalize();
        let view = Mat4::look_to_rh(self.position, forward, Vec3::Y);
        let proj = Mat4::perspective_rh_gl(self.fov_deg.to_radians(), aspect.max(0.1), 0.1, 1000.0);
        proj * view
    }
}

pub struct RenderEngine;

impl RenderEngine {
    pub fn new() -> Result<Self> {
        // TODO: winit window + wgpu device/surface/pipeline.
        Ok(Self)
    }

    pub fn render_frame(&mut self) -> Result<()> {
        // TODO: chunk meshes, lighting, shadows, water, entities, postprocess.
        Ok(())
    }
}
