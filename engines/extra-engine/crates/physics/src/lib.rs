//! AABB collisions, movement, player physics.

use extra_world::{BlockPos, World};

#[derive(Debug, Clone, Copy, Default)]
pub struct Aabb { pub min: [f32; 3], pub max: [f32; 3] }

#[derive(Debug, Clone, Default)]
pub struct PlayerPhysics {
    pub position: [f64; 3],
    pub velocity: [f64; 3],
    pub on_ground: bool,
}

impl PlayerPhysics {
    pub fn step(&mut self, _world: &World, _dt: f32) {
        // TODO: gravity, collision resolution, step height, fluid handling.
    }
}

pub fn block_aabb(_pos: BlockPos) -> Aabb {
    Aabb { min: [0.0, 0.0, 0.0], max: [1.0, 1.0, 1.0] }
}
