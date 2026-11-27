//! Chunks, block states, biomes, light, entities.

use serde::{Deserialize, Serialize};

pub const CHUNK_SIZE_X: usize = 16;
pub const CHUNK_SIZE_Y: usize = 384; // modern height range; adjust per version.
pub const CHUNK_SIZE_Z: usize = 16;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub struct BlockPos { pub x: i32, pub y: i32, pub z: i32 }

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub struct ChunkPos { pub x: i32, pub z: i32 }

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct BlockState(pub u32); // TODO: palette/blockstate mapping

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chunk {
    pub pos: ChunkPos,
    pub blocks: Vec<BlockState>, // flattened; replace with sections/palette
}

impl Chunk {
    pub fn new(pos: ChunkPos) -> Self {
        Self { pos, blocks: vec![BlockState(0); CHUNK_SIZE_X * CHUNK_SIZE_Y * CHUNK_SIZE_Z] }
    }
}

#[derive(Debug, Default)]
pub struct World {
    pub chunks: std::collections::HashMap<ChunkPos, Chunk>,
}
