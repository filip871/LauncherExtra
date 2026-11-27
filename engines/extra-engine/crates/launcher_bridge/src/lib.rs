//! Integration with ExtraLauncher: args, logs, profile/engine selection.

use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchRequest {
    pub server: Option<String>,
    pub username: String,
    pub uuid: String,
    pub access_token: Option<String>,
    pub game_dir: PathBuf,
    pub assets_dir: PathBuf,
}

pub fn parse_launch_args(_args: &[String]) -> Result<LaunchRequest> {
    // TODO: parse args passed from ExtraLauncher.
    anyhow::bail!("launcher args parsing not implemented yet")
}
