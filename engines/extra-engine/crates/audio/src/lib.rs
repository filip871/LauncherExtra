//! Audio engine and resource playback.

use anyhow::Result;

pub struct AudioEngine;

impl AudioEngine {
    pub fn new() -> Result<Self> { Ok(Self) }
    pub fn play_sound(&self, _name: &str) -> Result<()> {
        // TODO: load OGG/WAV from MC resources, spatial audio.
        Ok(())
    }
}
