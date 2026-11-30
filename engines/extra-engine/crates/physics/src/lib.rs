//! AABB collisions, movement, player physics.
//!
//! The physics are intentionally close to vanilla values (walk/sprint speed,
//! gravity, jump velocity) but keep the implementation small and predictable.

use extra_world::{BlockPos, World};
use glam::Vec3;

pub const PLAYER_HALF_WIDTH: f32 = 0.3;
pub const PLAYER_HEIGHT: f32 = 1.8;
pub const EYE_HEIGHT: f32 = 1.62;
pub const GRAVITY: f32 = 28.0;
pub const TERMINAL_VELOCITY: f32 = 54.0;
pub const JUMP_SPEED: f32 = 8.4;
pub const WALK_SPEED: f32 = 4.317;
pub const SPRINT_SPEED: f32 = 5.612;
pub const SNEAK_SPEED: f32 = 1.3;

#[derive(Debug, Clone, Copy, Default)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub fn new(min: Vec3, max: Vec3) -> Self {
        Self { min, max }
    }

    pub fn player(position: Vec3) -> Self {
        Self {
            min: position + Vec3::new(-PLAYER_HALF_WIDTH, 0.0, -PLAYER_HALF_WIDTH),
            max: position
                + Vec3::new(PLAYER_HALF_WIDTH, PLAYER_HEIGHT, PLAYER_HALF_WIDTH),
        }
    }

    pub fn block(position: BlockPos) -> Self {
        Self {
            min: Vec3::new(position.x as f32, position.y as f32, position.z as f32),
            max: Vec3::new(
                position.x as f32 + 1.0,
                position.y as f32 + 1.0,
                position.z as f32 + 1.0,
            ),
        }
    }

    pub fn intersects(&self, other: &Aabb) -> bool {
        self.min.x < other.max.x
            && self.max.x > other.min.x
            && self.min.y < other.max.y
            && self.max.y > other.min.y
            && self.min.z < other.max.z
            && self.max.z > other.min.z
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct MoveInput {
    pub forward: f32,
    pub right: f32,
    pub jump: bool,
    pub sneak: bool,
    pub sprint: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct Player {
    /// Feet position.
    pub position: Vec3,
    pub velocity: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub on_ground: bool,
}

impl Player {
    pub fn new(position: Vec3) -> Self {
        Self {
            position,
            velocity: Vec3::ZERO,
            yaw: 0.0,
            pitch: 0.0,
            on_ground: false,
        }
    }

    pub fn eye(&self) -> Vec3 {
        self.position + Vec3::new(0.0, EYE_HEIGHT, 0.0)
    }

    pub fn look_dir(&self) -> Vec3 {
        Vec3::new(
            self.yaw.cos() * self.pitch.cos(),
            self.pitch.sin(),
            self.yaw.sin() * self.pitch.cos(),
        )
        .normalize()
    }

    pub fn aabb(&self) -> Aabb {
        Aabb::player(self.position)
    }

    pub fn update(&mut self, world: &World, input: MoveInput, dt: f32) {
        let dt = dt.clamp(0.0, 0.05);
        if dt <= 0.0 {
            return;
        }

        self.unstuck(world);
        self.on_ground = collides_at(world, self.position - Vec3::new(0.0, 0.04, 0.0));

        if input.jump && self.on_ground {
            self.velocity.y = JUMP_SPEED;
            self.on_ground = false;
        }

        let forward = Vec3::new(self.yaw.cos(), 0.0, self.yaw.sin());
        let right = Vec3::new(-self.yaw.sin(), 0.0, self.yaw.cos());
        let mut wish = forward * input.forward + right * input.right;
        if wish.length_squared() > 1.0 {
            wish = wish.normalize();
        }

        let speed = if input.sneak {
            SNEAK_SPEED
        } else if input.sprint {
            SPRINT_SPEED
        } else {
            WALK_SPEED
        };
        let target = wish * speed;
        let acceleration = if self.on_ground { 18.0 } else { 4.0 };
        self.velocity.x = approach(self.velocity.x, target.x, acceleration * dt);
        self.velocity.z = approach(self.velocity.z, target.z, acceleration * dt);

        self.velocity.y = (self.velocity.y - GRAVITY * dt).max(-TERMINAL_VELOCITY);

        let hit_x = move_axis(world, &mut self.position, self.velocity.x * dt, 0);
        if hit_x {
            self.velocity.x = 0.0;
        }
        let hit_z = move_axis(world, &mut self.position, self.velocity.z * dt, 2);
        if hit_z {
            self.velocity.z = 0.0;
        }
        let falling = self.velocity.y <= 0.0;
        let hit_y = move_axis(world, &mut self.position, self.velocity.y * dt, 1);
        if hit_y {
            self.velocity.y = 0.0;
        }

        self.on_ground = (hit_y && falling)
            || collides_at(world, self.position - Vec3::new(0.0, 0.04, 0.0));
    }

    fn unstuck(&mut self, world: &World) {
        if !collides_at(world, self.position) {
            return;
        }
        for _ in 0..20 {
            self.position.y += 0.1;
            if !collides_at(world, self.position) {
                self.velocity = Vec3::ZERO;
                return;
            }
        }
    }
}

fn approach(value: f32, target: f32, max_delta: f32) -> f32 {
    if value < target {
        (value + max_delta).min(target)
    } else {
        (value - max_delta).max(target)
    }
}

fn collides_at(world: &World, position: Vec3) -> bool {
    let aabb = Aabb::player(position);
    let min_x = aabb.min.x.floor() as i32;
    let max_x = (aabb.max.x - 1e-4).floor() as i32;
    let min_y = aabb.min.y.floor() as i32;
    let max_y = (aabb.max.y - 1e-4).floor() as i32;
    let min_z = aabb.min.z.floor() as i32;
    let max_z = (aabb.max.z - 1e-4).floor() as i32;

    for y in min_y..=max_y {
        for z in min_z..=max_z {
            for x in min_x..=max_x {
                if world.is_solid(x, y, z) {
                    return true;
                }
            }
        }
    }
    false
}

fn move_axis(world: &World, position: &mut Vec3, delta: f32, axis: usize) -> bool {
    if delta.abs() < 1e-6 {
        return false;
    }
    let old = *position;
    let mut candidate = old;
    match axis {
        0 => candidate.x += delta,
        1 => candidate.y += delta,
        _ => candidate.z += delta,
    }
    if !collides_at(world, candidate) {
        *position = candidate;
        return false;
    }

    // Find the greatest safe fraction of the movement so the player rests
    // exactly against the block instead of hovering above it.
    let mut lo = 0.0f32;
    let mut hi = 1.0f32;
    for _ in 0..14 {
        let mid = (lo + hi) * 0.5;
        let mut test = old;
        match axis {
            0 => test.x = old.x + delta * mid,
            1 => test.y = old.y + delta * mid,
            _ => test.z = old.z + delta * mid,
        }
        if collides_at(world, test) {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    *position = old;
    match axis {
        0 => position.x = old.x + delta * lo,
        1 => position.y = old.y + delta * lo,
        _ => position.z = old.z + delta * lo,
    }
    true
}

#[derive(Debug, Clone, Copy)]
pub struct RayHit {
    pub block: BlockPos,
    /// Face normal pointing towards the ray origin.
    pub normal: (i32, i32, i32),
    pub distance: f32,
}

/// Amanatides & Woo voxel traversal. Returns the first solid block.
pub fn raycast(world: &World, origin: Vec3, direction: Vec3, max_distance: f32) -> Option<RayHit> {
    let dir = direction.normalize_or_zero();
    if dir == Vec3::ZERO {
        return None;
    }

    let mut x = origin.x.floor() as i32;
    let mut y = origin.y.floor() as i32;
    let mut z = origin.z.floor() as i32;

    let step_x = if dir.x > 0.0 { 1 } else if dir.x < 0.0 { -1 } else { 0 };
    let step_y = if dir.y > 0.0 { 1 } else if dir.y < 0.0 { -1 } else { 0 };
    let step_z = if dir.z > 0.0 { 1 } else if dir.z < 0.0 { -1 } else { 0 };

    let delta_x = if step_x == 0 { f32::INFINITY } else { (1.0 / dir.x).abs() };
    let delta_y = if step_y == 0 { f32::INFINITY } else { (1.0 / dir.y).abs() };
    let delta_z = if step_z == 0 { f32::INFINITY } else { (1.0 / dir.z).abs() };

    let mut max_x = if step_x == 0 {
        f32::INFINITY
    } else if step_x > 0 {
        (x as f32 + 1.0 - origin.x) * delta_x
    } else {
        (origin.x - x as f32) * delta_x
    };
    let mut max_y = if step_y == 0 {
        f32::INFINITY
    } else if step_y > 0 {
        (y as f32 + 1.0 - origin.y) * delta_y
    } else {
        (origin.y - y as f32) * delta_y
    };
    let mut max_z = if step_z == 0 {
        f32::INFINITY
    } else if step_z > 0 {
        (z as f32 + 1.0 - origin.z) * delta_z
    } else {
        (origin.z - z as f32) * delta_z
    };

    let mut normal = (0, 0, 0);
    let mut distance = 0.0f32;

    while distance <= max_distance {
        if world.is_solid(x, y, z) {
            return Some(RayHit {
                block: BlockPos { x, y, z },
                normal,
                distance,
            });
        }

        if max_x < max_y && max_x < max_z {
            x += step_x;
            distance = max_x;
            max_x += delta_x;
            normal = (-step_x, 0, 0);
        } else if max_y < max_z {
            y += step_y;
            distance = max_y;
            max_y += delta_y;
            normal = (0, -step_y, 0);
        } else {
            z += step_z;
            distance = max_z;
            max_z += delta_z;
            normal = (0, 0, -step_z);
        }
    }

    None
}

/// True when placing a block at `position` would intersect the player.
pub fn block_intersects_player(position: BlockPos, player: &Player) -> bool {
    Aabb::block(position).intersects(&player.aabb())
}
