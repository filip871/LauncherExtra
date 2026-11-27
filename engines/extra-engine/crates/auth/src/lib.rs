//! Microsoft/Mojang auth, sessions, online-mode compatibility.

use anyhow::Result;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GameProfile {
    pub id: Uuid,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub access_token: String,
    pub profile: GameProfile,
    pub online: bool,
}

pub async fn login_microsoft(_client_id: &str) -> Result<Session> {
    // TODO: device code flow -> Xbox Live -> XSTS -> Minecraft Services -> profile.
    anyhow::bail!("microsoft login not implemented yet")
}

pub fn offline_session(name: &str) -> Session {
    // Offline UUID; for real MC-compatible offline use server-expected format where needed.
    let id = Uuid::new_v5(&Uuid::NAMESPACE_DNS, format!("OfflinePlayer:{name}").as_bytes());
    Session { access_token: "0".into(), profile: GameProfile { id, name: name.into() }, online: false }
}
