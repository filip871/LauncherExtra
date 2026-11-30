//! Chunks, block states, biomes, light, entities.
//!
//! This is the deterministic, dependency-light world layer used by the
//! ExtraEngine v0 client. It stores one byte per block and generates a small
//! rolling terrain around the player.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const CHUNK_SIZE_X: usize = 16;
pub const CHUNK_SIZE_Y: usize = 128;
pub const CHUNK_SIZE_Z: usize = 16;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub struct BlockPos {
    pub x: i32,
    pub y: i32,
    pub z: i32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub struct ChunkPos {
    pub x: i32,
    pub z: i32,
}

impl ChunkPos {
    pub fn new(x: i32, z: i32) -> Self {
        Self { x, z }
    }

    pub fn from_world(x: i32, z: i32) -> Self {
        Self {
            x: x.div_euclid(CHUNK_SIZE_X as i32),
            z: z.div_euclid(CHUNK_SIZE_Z as i32),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[repr(u8)]
pub enum Block {
    #[default]
    Air = 0,
    Grass,
    Dirt,
    Stone,
    Sand,
    Log,
    Leaves,
    Planks,
    Cobblestone,
    Bedrock,
}

impl Block {
    pub fn is_air(self) -> bool {
        matches!(self, Block::Air)
    }

    pub fn is_solid(self) -> bool {
        !self.is_air()
    }

    /// Blocks that hide the face of a neighbouring block.
    pub fn is_opaque(self) -> bool {
        !self.is_air()
    }

    pub fn name(self) -> &'static str {
        match self {
            Block::Air => "Powietrze",
            Block::Grass => "Trawa",
            Block::Dirt => "Ziemia",
            Block::Stone => "Kamień",
            Block::Sand => "Piasek",
            Block::Log => "Drewno",
            Block::Leaves => "Liście",
            Block::Planks => "Deski",
            Block::Cobblestone => "Bruk",
            Block::Bedrock => "Bedrock",
        }
    }

    /// 4x4 atlas tile index.
    pub fn atlas_tile(self, face: Face) -> u32 {
        match self {
            Block::Air => 0,
            Block::Grass => match face {
                Face::PosY => 0,
                Face::NegY => 2,
                _ => 1,
            },
            Block::Dirt => 2,
            Block::Stone => 3,
            Block::Sand => 4,
            Block::Log => match face {
                Face::PosY | Face::NegY => 6,
                _ => 5,
            },
            Block::Leaves => 7,
            Block::Planks => 8,
            Block::Cobblestone => 9,
            Block::Bedrock => 10,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Face {
    PosX,
    NegX,
    PosY,
    NegY,
    PosZ,
    NegZ,
}

impl Face {
    pub const ALL: [Face; 6] = [
        Face::PosX,
        Face::NegX,
        Face::PosY,
        Face::NegY,
        Face::PosZ,
        Face::NegZ,
    ];

    pub fn normal(self) -> (i32, i32, i32) {
        match self {
            Face::PosX => (1, 0, 0),
            Face::NegX => (-1, 0, 0),
            Face::PosY => (0, 1, 0),
            Face::NegY => (0, -1, 0),
            Face::PosZ => (0, 0, 1),
            Face::NegZ => (0, 0, -1),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chunk {
    pub pos: ChunkPos,
    pub blocks: Vec<Block>,
}

impl Chunk {
    pub fn new(pos: ChunkPos) -> Self {
        Self {
            pos,
            blocks: vec![Block::Air; CHUNK_SIZE_X * CHUNK_SIZE_Y * CHUNK_SIZE_Z],
        }
    }

    #[inline]
    fn index(x: usize, y: usize, z: usize) -> usize {
        (y * CHUNK_SIZE_Z + z) * CHUNK_SIZE_X + x
    }

    #[inline]
    pub fn get(&self, x: i32, y: i32, z: i32) -> Block {
        if x < 0
            || y < 0
            || z < 0
            || x >= CHUNK_SIZE_X as i32
            || y >= CHUNK_SIZE_Y as i32
            || z >= CHUNK_SIZE_Z as i32
        {
            return Block::Air;
        }
        self.blocks[Self::index(x as usize, y as usize, z as usize)]
    }

    #[inline]
    pub fn set(&mut self, x: i32, y: i32, z: i32, block: Block) {
        if x < 0
            || y < 0
            || z < 0
            || x >= CHUNK_SIZE_X as i32
            || y >= CHUNK_SIZE_Y as i32
            || z >= CHUNK_SIZE_Z as i32
        {
            return;
        }
        let index = Self::index(x as usize, y as usize, z as usize);
        self.blocks[index] = block;
    }
}

#[derive(Debug, Default)]
pub struct World {
    chunks: HashMap<ChunkPos, Chunk>,
}

impl World {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn chunk_count(&self) -> usize {
        self.chunks.len()
    }

    pub fn chunks(&self) -> impl Iterator<Item = &Chunk> {
        self.chunks.values()
    }

    pub fn get_chunk(&self, pos: ChunkPos) -> Option<&Chunk> {
        self.chunks.get(&pos)
    }

    pub fn ensure_chunk(&mut self, pos: ChunkPos) -> &mut Chunk {
        self.chunks
            .entry(pos)
            .or_insert_with(|| generate_chunk(pos))
    }

    /// Generate every chunk in a square around `center`.
    pub fn generate_around(&mut self, center: ChunkPos, radius: i32) {
        for dz in -radius..=radius {
            for dx in -radius..=radius {
                self.ensure_chunk(ChunkPos::new(center.x + dx, center.z + dz));
            }
        }
    }

    #[inline]
    pub fn get_block(&self, x: i32, y: i32, z: i32) -> Block {
        if y < 0 {
            return Block::Bedrock;
        }
        if y >= CHUNK_SIZE_Y as i32 {
            return Block::Air;
        }
        let cp = ChunkPos::from_world(x, z);
        let Some(chunk) = self.chunks.get(&cp) else {
            return Block::Air;
        };
        chunk.get(
            x.rem_euclid(CHUNK_SIZE_X as i32),
            y,
            z.rem_euclid(CHUNK_SIZE_Z as i32),
        )
    }

    pub fn set_block(&mut self, x: i32, y: i32, z: i32, block: Block) -> bool {
        if !(0..CHUNK_SIZE_Y as i32).contains(&y) {
            return false;
        }
        let cp = ChunkPos::from_world(x, z);
        let Some(chunk) = self.chunks.get_mut(&cp) else {
            return false;
        };
        chunk.set(
            x.rem_euclid(CHUNK_SIZE_X as i32),
            y,
            z.rem_euclid(CHUNK_SIZE_Z as i32),
            block,
        );
        true
    }

    #[inline]
    pub fn is_solid(&self, x: i32, y: i32, z: i32) -> bool {
        self.get_block(x, y, z).is_solid()
    }

    /// Y coordinate of the first air block above the terrain column.
    pub fn surface_y(&self, x: i32, z: i32) -> i32 {
        for y in (0..CHUNK_SIZE_Y as i32).rev() {
            if self.get_block(x, y, z).is_solid() {
                return y + 1;
            }
        }
        1
    }
}

/// Cheap deterministic hash used by terrain and the texture atlas.
pub fn hash2(x: i32, z: i32, seed: u32) -> u32 {
    let mut h = (x as u32)
        .wrapping_mul(374_761_393)
        .wrapping_add((z as u32).wrapping_mul(668_265_263))
        .wrapping_add(seed);
    h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
    h ^ (h >> 16)
}

fn terrain_height(wx: i32, wz: i32) -> i32 {
    let x = wx as f32;
    let z = wz as f32;
    let h = 42.0
        + 6.0 * (x * 0.035).sin()
        + 5.0 * (z * 0.028).cos()
        + 3.0 * ((x + z) * 0.021).sin()
        + 1.5 * ((x * 0.11).sin() * (z * 0.09).cos());
    h.round().clamp(4.0, (CHUNK_SIZE_Y - 20) as f32) as i32
}

fn generate_chunk(pos: ChunkPos) -> Chunk {
    let mut chunk = Chunk::new(pos);
    let base_x = pos.x * CHUNK_SIZE_X as i32;
    let base_z = pos.z * CHUNK_SIZE_Z as i32;

    for x in 0..CHUNK_SIZE_X {
        for z in 0..CHUNK_SIZE_Z {
            let wx = base_x + x as i32;
            let wz = base_z + z as i32;
            let height = terrain_height(wx, wz);
            for y in 0..=height {
                let block = if y == 0 {
                    Block::Bedrock
                } else if y == height {
                    if height <= 44 {
                        Block::Sand
                    } else {
                        Block::Grass
                    }
                } else if y >= height - 3 {
                    Block::Dirt
                } else {
                    Block::Stone
                };
                chunk.set(x as i32, y, z as i32, block);
            }
        }
    }

    // Sparse trees, kept inside the chunk so no neighbour writes are needed.
    for x in 2..CHUNK_SIZE_X as i32 - 2 {
        for z in 2..CHUNK_SIZE_Z as i32 - 2 {
            let wx = base_x + x;
            let wz = base_z + z;
            let height = terrain_height(wx, wz);
            if height <= 45 {
                continue;
            }
            let r = hash2(wx, wz, 0x9e37_79b9);
            if r % 113 != 0 {
                continue;
            }
            if chunk.get(x, height, z) != Block::Grass {
                continue;
            }

            let trunk_height = 4 + ((r >> 8) % 2) as i32;
            for dy in 1..=trunk_height {
                chunk.set(x, height + dy, z, Block::Log);
            }

            let top = height + trunk_height;
            for dy in -2i32..=2 {
                for dx in -2i32..=2 {
                    for dz in -2i32..=2 {
                        if dx.abs() + dz.abs() + dy.abs() > 4 {
                            continue;
                        }
                        let lx = x + dx;
                        let ly = top + dy;
                        let lz = z + dz;
                        if chunk.get(lx, ly, lz).is_air() {
                            chunk.set(lx, ly, lz, Block::Leaves);
                        }
                    }
                }
            }
        }
    }

    chunk
}
